import type { IdentityRuntimeConfig } from '@/types';

const LOCAL_DEV_BASE_URL = 'http://localhost:3000';

function readConfigValue(key: string): string {
    return process.env[key]?.trim() || '';
}

/**
 * `baseUrl` reports only what is configured, so callers that must fail closed on a missing issuer
 * can detect it. The auth server alone falls back to a loopback default via
 * `getBaseUrlOrDefault()`, which keeps the app bootable without configuration.
 */
export function getIdentityRuntimeConfig(): IdentityRuntimeConfig {
    const baseUrl = readConfigValue('SKYTEST_BASE_URL');

    return {
        baseUrl,
        mcpResourceUri: readConfigValue('MCP_RESOURCE_URI'),
        isConfigured: baseUrl.length > 0,
    };
}

export function getBaseUrlOrDefault(): string {
    return readConfigValue('SKYTEST_BASE_URL') || LOCAL_DEV_BASE_URL;
}

/**
 * Origins allowed to submit an authentication request. Sign-in is origin checked, so a deployment
 * reached by more than one hostname (loopback plus a LAN address, say) has to list each one.
 */
export function getTrustedOrigins(): string[] {
    const configured = readConfigValue('SKYTEST_TRUSTED_ORIGINS')
        .split(',')
        .map((value) => value.trim())
        .filter((value) => value.length > 0);

    return configured.length > 0 ? configured : [getBaseUrlOrDefault()];
}

export function getAuthSecret(): string | undefined {
    return readConfigValue('BETTER_AUTH_SECRET') || undefined;
}
