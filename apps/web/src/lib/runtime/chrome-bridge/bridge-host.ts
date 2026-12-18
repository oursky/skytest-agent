import { AgentOverChromeBridge } from '@midscene/web/bridge-mode';
import { config } from '@/config/app';
import { ConfigurationError } from '@/lib/core/errors';
import { createLogger } from '@/lib/core/logger';
import { BridgeAuthProxy } from '@/lib/runtime/chrome-bridge/bridge-auth-proxy';
import { ChromeBridgeError, mapChromeBridgeError } from '@/lib/runtime/chrome-bridge/bridge-errors';

const logger = createLogger('runtime:chrome-bridge-host');

export interface ChromeBridgeHostStatus {
    enabled: boolean;
    configured: boolean;
    connected: boolean;
    publicEndpoint: string;
}

export interface ChromeBridgeConnectOptions {
    url: string;
    modelConfig: Record<string, string | number>;
    onTaskStartTip?: (tip: string) => Promise<void>;
    connectTimeoutMs?: number;
}

export interface BridgeEndpointOptions {
    publicHost: string;
    publicPort: number;
    publicUrl: string;
    pairingToken: string;
}

/**
 * Builds the Bridge Server URL the runner extension connects to.
 *
 * A tunnel that forwards one hostname routes the bridge by path, so the extension must
 * use that URL without a port. A direct deployment uses the bridge's own port.
 */
export function buildBridgeEndpoint(options: BridgeEndpointOptions): string {
    const { publicHost, publicPort, publicUrl, pairingToken } = options;
    const base = publicUrl
        ? publicUrl.replace(/\/+$/, '')
        : `ws://${publicHost === '0.0.0.0' ? '<control-plane-host>' : publicHost}:${publicPort}`;
    return `${base}/?token=${pairingToken}`;
}

/**
 * Owns the remote Chrome connection for the control plane.
 *
 * The upstream bridge server only accepts a single client and has no credential
 * support, so it stays on loopback behind a token-authenticating proxy. The extension
 * on the runner laptop points at the proxy, and the proxy forwards the socket.io
 * traffic to the bridge server.
 */
export class ChromeBridgeHost {
    private proxy: BridgeAuthProxy | null = null;
    private agent: AgentOverChromeBridge | null = null;
    private rejectionHandler: ((reason: unknown) => void) | null = null;

    private get bridgeConfig() {
        return config.test.chromeBridge;
    }

    getStatus(): ChromeBridgeHostStatus {
        return {
            enabled: this.bridgeConfig.enabled,
            configured: this.bridgeConfig.pairingToken.length > 0,
            connected: this.agent !== null,
            publicEndpoint: this.getPublicEndpoint(),
        };
    }

    getPublicEndpoint(): string {
        return buildBridgeEndpoint(this.bridgeConfig);
    }

    private ensureConfigured(): void {
        if (!this.bridgeConfig.enabled) {
            throw new ChromeBridgeError(
                'The Chrome Bridge backend is disabled. Set GREENTEST_CHROME_BRIDGE_ENABLED=true to enable it.',
                'BRIDGE_DISABLED'
            );
        }
        if (!this.bridgeConfig.pairingToken) {
            throw new ChromeBridgeError(
                'The Chrome Bridge pairing token is not configured. Set GREENTEST_CHROME_BRIDGE_PAIRING_TOKEN.',
                'BRIDGE_NOT_CONFIGURED'
            );
        }
    }

    /**
     * The upstream bridge server starts its listener inside a floating promise, so a
     * bind failure surfaces as an unhandled rejection. Without this guard the control
     * plane process would exit on a port clash.
     */
    private installRejectionGuard(): void {
        if (this.rejectionHandler) {
            return;
        }
        this.rejectionHandler = (reason: unknown) => {
            const message = reason instanceof Error ? reason.message : String(reason);
            if (/bridge/i.test(message)) {
                logger.warn('Chrome Bridge server rejected an operation', { reason: message });
                return;
            }
            logger.error('Unhandled promise rejection while the Chrome Bridge host is active', { reason: message });
        };
        process.on('unhandledRejection', this.rejectionHandler);
    }

    private removeRejectionGuard(): void {
        if (!this.rejectionHandler) {
            return;
        }
        process.removeListener('unhandledRejection', this.rejectionHandler);
        this.rejectionHandler = null;
    }

    async start(): Promise<void> {
        this.ensureConfigured();
        if (this.proxy) {
            return;
        }

        const proxy = new BridgeAuthProxy({
            listenHost: this.bridgeConfig.publicHost,
            listenPort: this.bridgeConfig.publicPort,
            upstreamHost: '127.0.0.1',
            upstreamPort: this.bridgeConfig.internalPort,
            token: this.bridgeConfig.pairingToken,
            allowedExtensionOrigins: this.bridgeConfig.allowedExtensionOrigins,
            allowAnyExtensionOrigin: this.bridgeConfig.allowAnyExtensionOrigin,
            requireToken: this.bridgeConfig.requireToken,
        });

        await proxy.start();
        this.proxy = proxy;
        this.installRejectionGuard();
        logger.info('Chrome Bridge host ready', {
            publicPort: this.bridgeConfig.publicPort,
            requireToken: this.bridgeConfig.requireToken,
            allowedExtensionOrigins: this.bridgeConfig.allowedExtensionOrigins,
            allowAnyExtensionOrigin: this.bridgeConfig.allowAnyExtensionOrigin,
        });
        if (!this.bridgeConfig.requireToken && this.bridgeConfig.allowedExtensionOrigins.length === 0) {
            logger.warn(
                'Chrome Bridge accepts any chrome-extension:// origin. Set GREENTEST_CHROME_BRIDGE_ALLOWED_EXTENSION_IDS to pin the runner extension.'
            );
        }
    }

    async stop(): Promise<void> {
        await this.disconnect();
        if (this.proxy) {
            await this.proxy.stop();
            this.proxy = null;
        }
        this.removeRejectionGuard();
    }

    /**
     * Opens a tab on the runner laptop and returns the agent that drives it. Only one
     * bridge agent can be active at a time: the upstream bridge server accepts a single
     * client and drives a single tab.
     */
    async connect(options: ChromeBridgeConnectOptions): Promise<AgentOverChromeBridge> {
        await this.start();
        await this.disconnect();

        const agent = new AgentOverChromeBridge({
            host: '127.0.0.1',
            port: this.bridgeConfig.internalPort,
            closeConflictServer: true,
            serverListeningTimeout: false,
            closeNewTabsAfterDisconnect: true,
            enableWaterFlowAnimation: false,
            modelConfig: options.modelConfig,
            ...(options.onTaskStartTip ? { onTaskStartTip: options.onTaskStartTip } : {}),
        });

        this.agent = agent;

        try {
            await agent.connectNewTabWithUrl(options.url, {
                timeout: options.connectTimeoutMs ?? config.test.browser.timeout * 2,
            });
        } catch (error) {
            this.agent = null;
            await agent.destroy(true).catch(() => undefined);
            throw mapChromeBridgeError(error, { phase: 'connect' });
        }

        return agent;
    }

    async disconnect(): Promise<void> {
        const agent = this.agent;
        this.agent = null;
        if (!agent) {
            return;
        }
        await agent.destroy(true).catch((error) => {
            logger.warn('Failed to close the Chrome Bridge session cleanly', {
                error: error instanceof Error ? error.message : String(error),
            });
        });
    }
}

let hostInstance: ChromeBridgeHost | null = null;

export function getChromeBridgeHost(): ChromeBridgeHost {
    if (!hostInstance) {
        hostInstance = new ChromeBridgeHost();
    }
    return hostInstance;
}

export function assertChromeBridgeAvailable(): void {
    if (!config.test.chromeBridge.enabled) {
        throw new ConfigurationError(
            'The Chrome Bridge backend is disabled. Set GREENTEST_CHROME_BRIDGE_ENABLED=true to enable it.',
            'browser-backend'
        );
    }
}
