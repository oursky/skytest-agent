import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ENV = {
    SKYTEST_BASE_URL: 'http://localhost:3000',
    MCP_RESOURCE_URI: 'http://localhost:3000/api/mcp',
    BETTER_AUTH_SECRET: 'test-secret-value-that-is-long-enough-000000',
    DATABASE_URL: 'postgresql://postgres:postgres@127.0.0.1:5432/skytest_agent?schema=public',
};

function clearSignUpSwitch(): void {
    delete process.env.SKYTEST_DISABLE_SIGN_UP;
}

describe('auth server sign-up switch', () => {
    beforeEach(() => {
        vi.resetModules();
        clearSignUpSwitch();
        Object.assign(process.env, ENV);
    });

    afterEach(clearSignUpSwitch);

    it('disables password sign-up when SKYTEST_DISABLE_SIGN_UP is true', async () => {
        process.env.SKYTEST_DISABLE_SIGN_UP = 'true';

        const { auth } = await import('@/lib/auth/server');

        expect(auth.options.emailAndPassword?.disableSignUp).toBe(true);
    });

    it('leaves password sign-up enabled by default', async () => {
        const { auth } = await import('@/lib/auth/server');

        expect(auth.options.emailAndPassword?.disableSignUp).toBe(false);
    });
});
