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

const extensionIds = (process.env.SKYTEST_CHROME_BRIDGE_ALLOWED_EXTENSION_IDS ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id.length > 0);

/**
 * Chrome Bridge settings. Kept beside app.ts because the bridge already occupies a large
 * share of it and the file has a line-count guardrail.
 */
export const chromeBridgeConfig = {
    enabled: parseBooleanEnv('SKYTEST_CHROME_BRIDGE_ENABLED', false),
    pairingToken: (process.env.SKYTEST_CHROME_BRIDGE_PAIRING_TOKEN ?? '').trim(),
    requireToken: parseBooleanEnv('SKYTEST_CHROME_BRIDGE_REQUIRE_TOKEN', false),
    allowedExtensionOrigins: extensionIds
        .filter((id) => id !== '*')
        .map((id) => `chrome-extension://${id}`),
    allowAnyExtensionOrigin: extensionIds.includes('*'),
    publicHost: (process.env.SKYTEST_CHROME_BRIDGE_PUBLIC_HOST ?? '0.0.0.0').trim(),
    publicPort: parseBoundedIntEnv({
        name: 'SKYTEST_CHROME_BRIDGE_PUBLIC_PORT',
        fallback: 3766,
        min: 1,
        max: 65_535,
    }),
    internalPort: parseBoundedIntEnv({
        name: 'SKYTEST_CHROME_BRIDGE_INTERNAL_PORT',
        fallback: 3767,
        min: 1,
        max: 65_535,
    }),
    allowedHosts: (process.env.SKYTEST_CHROME_BRIDGE_ALLOWED_HOSTS ?? '')
        .split(',')
        .map((host) => host.trim())
        .filter((host) => host.length > 0),
};
