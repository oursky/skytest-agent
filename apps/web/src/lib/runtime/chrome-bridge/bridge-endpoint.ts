/**
 * The Bridge Server URL the runner extension connects to.
 *
 * Kept free of imports so the smoke script and the control plane agree on one shape.
 */

export interface BridgeEndpointOptions {
    publicHost: string;
    publicPort: number;
    publicUrl: string;
    pairingToken: string;
}

/**
 * Builds the Bridge Server URL from the endpoint options.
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
 * The HTTP form of the bridge endpoint, for probes that speak HTTP rather than
 * socket.io.
 */
export function buildBridgeHttpEndpoint(options: BridgeEndpointOptions): string {
    return buildBridgeEndpoint(options)
        .replace(/^wss:\/\//, 'https://')
        .replace(/^ws:\/\//, 'http://');
}
