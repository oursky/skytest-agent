import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
    getAllowedLoginEmails,
    getIdentityRuntimeConfig,
} from '@/lib/security/identity-config';

const SECURITY_ENV_KEYS = ['SKYTEST_DISABLE_SIGN_UP', 'SKYTEST_ALLOWED_LOGIN_EMAILS'] as const;

function clearSecurityEnv(): void {
    for (const key of SECURITY_ENV_KEYS) {
        delete process.env[key];
    }
}

describe('getIdentityRuntimeConfig sign-up switch', () => {
    beforeEach(clearSecurityEnv);
    afterEach(clearSecurityEnv);

    it('offers sign-up by default', () => {
        expect(getIdentityRuntimeConfig().signUpEnabled).toBe(true);
    });

    it('closes sign-up when SKYTEST_DISABLE_SIGN_UP is true', () => {
        process.env.SKYTEST_DISABLE_SIGN_UP = 'true';

        expect(getIdentityRuntimeConfig().signUpEnabled).toBe(false);
    });

    it('keeps sign-up open when SKYTEST_DISABLE_SIGN_UP is false', () => {
        process.env.SKYTEST_DISABLE_SIGN_UP = ' false ';

        expect(getIdentityRuntimeConfig().signUpEnabled).toBe(true);
    });

    it('rejects a malformed SKYTEST_DISABLE_SIGN_UP value', () => {
        process.env.SKYTEST_DISABLE_SIGN_UP = 'yes';

        expect(() => getIdentityRuntimeConfig()).toThrow(/SKYTEST_DISABLE_SIGN_UP/);
    });

    it('keeps the allowlist out of the client runtime config', () => {
        process.env.SKYTEST_ALLOWED_LOGIN_EMAILS = 'owner@example.com';
        const config = getIdentityRuntimeConfig();

        expect(config).not.toHaveProperty('allowedLoginEmails');
        expect(JSON.stringify(config)).not.toContain('owner@example.com');
    });
});

describe('getAllowedLoginEmails', () => {
    beforeEach(clearSecurityEnv);
    afterEach(clearSecurityEnv);

    it('returns an empty list when unset', () => {
        expect(getAllowedLoginEmails()).toEqual([]);
    });

    it('trims, lowercases and splits the configured addresses', () => {
        process.env.SKYTEST_ALLOWED_LOGIN_EMAILS = ' Owner@Example.com , second@example.com ';

        expect(getAllowedLoginEmails()).toEqual(['owner@example.com', 'second@example.com']);
    });

    it('rejects a malformed address', () => {
        process.env.SKYTEST_ALLOWED_LOGIN_EMAILS = 'owner@example.com; second@example.com';

        expect(() => getAllowedLoginEmails()).toThrow(/SKYTEST_ALLOWED_LOGIN_EMAILS/);
    });

    it('rejects a value that lists no usable address', () => {
        process.env.SKYTEST_ALLOWED_LOGIN_EMAILS = ',';

        expect(() => getAllowedLoginEmails()).toThrow(/SKYTEST_ALLOWED_LOGIN_EMAILS/);
    });
});
