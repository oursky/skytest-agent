import { parseBoundedIntEnv } from '@/lib/core/env';

function parseBooleanEnv(name: string, fallback: boolean): boolean {
    const raw = process.env[name];
    if (typeof raw === 'undefined' || raw.trim() === '') {
        return fallback;
    }

    if (raw === 'true') {
        return true;
    }
    if (raw === 'false') {
        return false;
    }

    throw new Error(`${name} must be "true" or "false" when set`);
}

const extensionIds = (process.env.GREENTEST_CHROME_BRIDGE_ALLOWED_EXTENSION_IDS ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id.length > 0);

/**
 * Chrome Bridge settings. Kept beside app.ts because the bridge already occupies a large
 * share of it and the file has a line-count guardrail.
 */
export const chromeBridgeConfig = {
    enabled: parseBooleanEnv('GREENTEST_CHROME_BRIDGE_ENABLED', false),
    pairingToken: (process.env.GREENTEST_CHROME_BRIDGE_PAIRING_TOKEN ?? '').trim(),
    requireToken: parseBooleanEnv('GREENTEST_CHROME_BRIDGE_REQUIRE_TOKEN', true),
    allowedExtensionOrigins: extensionIds
        .filter((id) => id !== '*')
        .map((id) => `chrome-extension://${id}`),
    allowAnyExtensionOrigin: extensionIds.includes('*'),
    publicHost: (process.env.GREENTEST_CHROME_BRIDGE_PUBLIC_HOST ?? '0.0.0.0').trim(),
    /**
     * The URL the runner extension connects to, when the bridge is not reachable on the
     * public host and port directly. A tunnel that forwards one hostname routes the
     * bridge by path, so the endpoint is the tunnel URL without a port. Empty means the
     * extension connects to `publicHost:publicPort`.
     */
    publicUrl: (process.env.GREENTEST_CHROME_BRIDGE_PUBLIC_URL ?? '').trim(),
    publicPort: parseBoundedIntEnv({
        name: 'GREENTEST_CHROME_BRIDGE_PUBLIC_PORT',
        fallback: 3766,
        min: 1,
        max: 65_535,
    }),
    internalPort: parseBoundedIntEnv({
        name: 'GREENTEST_CHROME_BRIDGE_INTERNAL_PORT',
        fallback: 3767,
        min: 1,
        max: 65_535,
    }),
    allowedHosts: (process.env.GREENTEST_CHROME_BRIDGE_ALLOWED_HOSTS ?? '')
        .split(',')
        .map((host) => host.trim())
        .filter((host) => host.length > 0),
};
