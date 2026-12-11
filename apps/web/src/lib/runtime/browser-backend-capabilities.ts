import {
    CHROME_BRIDGE_BACKEND_CAPABILITIES,
    PLAYWRIGHT_BACKEND_CAPABILITIES,
    isBrowserBackendKind,
    type BrowserBackendCapabilities,
    type BrowserBackendKind,
} from '@/lib/runtime/browser-backend';
import type { BrowserConfig, TargetConfig, TestStep } from '@/types';

export function getBrowserBackendCapabilities(kind: BrowserBackendKind): BrowserBackendCapabilities {
    return kind === 'chrome-bridge'
        ? CHROME_BRIDGE_BACKEND_CAPABILITIES
        : PLAYWRIGHT_BACKEND_CAPABILITIES;
}

export function isBrowserTargetConfig(config: BrowserConfig | TargetConfig): config is BrowserConfig {
    return !('type' in config && config.type === 'android');
}

export function resolveBrowserBackendKind(
    targetConfigs: Record<string, BrowserConfig | TargetConfig>
): BrowserBackendKind {
    const kinds = Object.values(targetConfigs)
        .filter(isBrowserTargetConfig)
        .map((config) => config.backend)
        .filter((backend): backend is BrowserBackendKind => isBrowserBackendKind(backend));

    return kinds.includes('chrome-bridge') ? 'chrome-bridge' : 'playwright';
}

export interface BrowserBackendSupportInput {
    targetConfigs: Record<string, BrowserConfig | TargetConfig>;
    steps?: TestStep[];
    backendKind: BrowserBackendKind;
    bridgeAllowedHosts?: string[];
}

function hostMatchesAllowlist(host: string, allowedHosts: string[]): boolean {
    const normalizedHost = host.toLowerCase();
    return allowedHosts.some((allowed) => {
        const candidate = allowed.trim().toLowerCase();
        if (!candidate) {
            return false;
        }
        if (candidate === '*') {
            return true;
        }
        return normalizedHost === candidate || normalizedHost.endsWith(`.${candidate}`);
    });
}

/**
 * Rejects test cases the selected browser backend cannot execute. Called at dispatch
 * time so an unsupported combination fails before a run is claimed, instead of halfway
 * through a step.
 */
export function validateBrowserBackendSupport(input: BrowserBackendSupportInput): string | null {
    const { targetConfigs, steps = [], backendKind, bridgeAllowedHosts = [] } = input;

    if (backendKind !== 'chrome-bridge') {
        return null;
    }

    const browserTargets = Object.entries(targetConfigs).filter(([, config]) => isBrowserTargetConfig(config));

    if (browserTargets.length > 1) {
        return 'The Chrome Bridge backend drives one browser target per run. Split the test case into separate targets or use the Playwright backend.';
    }

    for (const [targetId, config] of browserTargets) {
        const browserConfig = config as BrowserConfig;

        if (browserConfig.loginFlowId) {
            return `Login flow "${browserConfig.loginFlowId}" cannot transfer session state to a Chrome Bridge browser. Remove the login flow or use the Playwright backend.`;
        }

        if (browserConfig.webauthnVirtualAuthenticator) {
            return `Browser target "${targetId}" requests a virtual passkey authenticator, which the Chrome Bridge backend cannot install. Use the Playwright backend for passkey flows.`;
        }
    }

    if (steps.some((step) => step.type === 'playwright-code')) {
        return 'The Chrome Bridge backend cannot execute playwright-code steps because it exposes no Playwright page. Use the Playwright backend for code steps.';
    }

    if (bridgeAllowedHosts.length > 0) {
        for (const [, config] of browserTargets) {
            const browserConfig = config as BrowserConfig;
            if (!browserConfig.url) {
                continue;
            }
            let host: string;
            try {
                host = new URL(browserConfig.url).hostname;
            } catch {
                return `Browser target URL "${browserConfig.url}" is not a valid URL.`;
            }
            if (!hostMatchesAllowlist(host, bridgeAllowedHosts)) {
                return `The Chrome Bridge backend may only open allowlisted hosts. "${host}" is not allowed.`;
            }
        }
    }

    return null;
}
