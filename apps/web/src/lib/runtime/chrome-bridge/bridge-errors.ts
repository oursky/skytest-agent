export type ChromeBridgeErrorCode =
    | 'BRIDGE_NOT_CONFIGURED'
    | 'BRIDGE_DISABLED'
    | 'NO_CLIENT_CONNECTED'
    | 'APPROVAL_DENIED'
    | 'BRIDGE_TIMEOUT'
    | 'BRIDGE_DISCONNECTED'
    | 'BRIDGE_UNAVAILABLE'
    | 'BRIDGE_UNKNOWN';

export class ChromeBridgeError extends Error {
    constructor(
        message: string,
        public readonly code: ChromeBridgeErrorCode
    ) {
        super(message);
        this.name = 'ChromeBridgeError';
        Object.setPrototypeOf(this, ChromeBridgeError.prototype);
    }
}

const NO_CLIENT_PATTERNS = [/no-client-connected/i, /no extension connected/i];
const APPROVAL_PATTERNS = [/connection denied by user/i, /denied by user/i];
const TIMEOUT_PATTERNS = [/bridge call timeout/i, /timed? ?out/i];
const DISCONNECT_PATTERNS = [/connection lost/i, /socket hang up/i, /disconnect/i];

/**
 * Maps raw Midscene bridge failures onto codes the run pipeline can report. Bridge
 * errors are infrastructure failures, never application failures, so they must not be
 * attributed to the system under test.
 */
export interface MapChromeBridgeErrorOptions {
    /** Where the failure happened. During connect, the extension's approval prompt is the likely cause. */
    phase?: 'connect' | 'run';
}

export function mapChromeBridgeError(
    error: unknown,
    options?: MapChromeBridgeErrorOptions
): ChromeBridgeError {
    if (error instanceof ChromeBridgeError) {
        return error;
    }

    const message = error instanceof Error ? error.message : String(error);

    if (NO_CLIENT_PATTERNS.some((pattern) => pattern.test(message))) {
        return new ChromeBridgeError(
            'No Chrome extension is connected to the bridge. Start the Midscene extension on the runner laptop and allow the connection.',
            'NO_CLIENT_CONNECTED'
        );
    }

    if (APPROVAL_PATTERNS.some((pattern) => pattern.test(message))) {
        return new ChromeBridgeError(
            'The Chrome extension connection was denied on the runner laptop.',
            'APPROVAL_DENIED'
        );
    }

    if (TIMEOUT_PATTERNS.some((pattern) => pattern.test(message))) {
        return new ChromeBridgeError(
            `The Chrome extension did not respond in time: ${message}`,
            'BRIDGE_TIMEOUT'
        );
    }

    if (options?.phase === 'connect' && DISCONNECT_PATTERNS.some((pattern) => pattern.test(message))) {
        return new ChromeBridgeError(
            'The Chrome extension dropped the connection while pairing. Approve the prompt within 30 seconds, or tick "Remember this choice", then run again.',
            'APPROVAL_DENIED'
        );
    }

    if (DISCONNECT_PATTERNS.some((pattern) => pattern.test(message))) {
        return new ChromeBridgeError(
            `The Chrome extension disconnected during the run: ${message}`,
            'BRIDGE_DISCONNECTED'
        );
    }

    return new ChromeBridgeError(`Chrome Bridge failure: ${message}`, 'BRIDGE_UNKNOWN');
}
