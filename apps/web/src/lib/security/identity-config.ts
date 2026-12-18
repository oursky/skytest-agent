import type { IdentityRuntimeConfig } from '@/types';

const LOCAL_DEV_BASE_URL = 'http://localhost:3000';

function readConfigValue(key: string): string {
    if (typeof process === 'undefined' || !process.env) {
        return '';
    }
    return process.env[key]?.trim() || '';
}

function readSignUpEnabled(): boolean {
    const value = readConfigValue('GREENTEST_DISABLE_SIGN_UP');
    if (value === '' || value === 'false') {
        return true;
    }
    if (value === 'true') {
        return false;
    }
    throw new Error(`GREENTEST_DISABLE_SIGN_UP must be "true" or "false", received "${value}"`);
}

function isEmailAddress(value: string): boolean {
    const parts = value.split('@');
    if (parts.length !== 2) {
        return false;
    }
    const [local, domain] = parts;
    return local.length > 0 && domain.length > 0 && !/\s/.test(value);
}

/**
 * `baseUrl` reports only what is configured, so callers that must fail closed on a missing issuer
 * can detect it. The auth server alone falls back to a loopback default via
 * `getBaseUrlOrDefault()`, which keeps the app bootable without configuration.
 */
export function getIdentityRuntimeConfig(): IdentityRuntimeConfig {
    const baseUrl = readConfigValue('GREENTEST_BASE_URL');

    return {
        baseUrl,
        mcpResourceUri: readConfigValue('MCP_RESOURCE_URI'),
        isConfigured: baseUrl.length > 0,
        signUpEnabled: readSignUpEnabled(),
    };
}

export function getBaseUrlOrDefault(): string {
    return readConfigValue('GREENTEST_BASE_URL') || LOCAL_DEV_BASE_URL;
}

/**
 * Origins allowed to submit an authentication request. Sign-in is origin checked, so a deployment
 * reached by more than one hostname (loopback plus a LAN address, say) has to list each one.
 */
export function getTrustedOrigins(): string[] {
    const configured = readConfigValue('GREENTEST_TRUSTED_ORIGINS')
        .split(',')
        .map((value) => value.trim())
        .filter((value) => value.length > 0);

    return configured.length > 0 ? configured : [getBaseUrlOrDefault()];
}

export function getAuthSecret(): string | undefined {
    return readConfigValue('BETTER_AUTH_SECRET') || undefined;
}

/**
 * Addresses allowed to sign in and sign up. Server-only: this list is deliberately absent from
 * `IdentityRuntimeConfig`, which is serialised into the page for the browser.
 */
export function getAllowedLoginEmails(): string[] {
    const configured = readConfigValue('GREENTEST_ALLOWED_LOGIN_EMAILS');
    if (configured.length === 0) {
        return [];
    }

    const emails = configured
        .split(',')
        .map((value) => value.trim().toLowerCase())
        .filter((value) => value.length > 0);

    if (emails.length === 0) {
        throw new Error('GREENTEST_ALLOWED_LOGIN_EMAILS must list at least one address or be empty');
    }

    const malformed = emails.filter((value) => !isEmailAddress(value));
    if (malformed.length > 0) {
        throw new Error(
            `GREENTEST_ALLOWED_LOGIN_EMAILS contains an address that is not an email: ${malformed.join(', ')}`,
        );
    }

    return emails;
}
