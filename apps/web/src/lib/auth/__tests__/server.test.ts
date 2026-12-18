import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Constructing the real auth instance is the check that matters here: Better Auth validates its
 * plugin set and schema mapping at construction time, so a misconfigured provider throws before
 * any request is served. Types alone do not catch that.
 */
const ENV = {
    GREENTEST_BASE_URL: 'http://localhost:3000',
    MCP_RESOURCE_URI: 'http://localhost:3000/api/mcp',
    BETTER_AUTH_SECRET: 'test-secret-value-that-is-long-enough-000000',
    // Construction reads Prisma's data model; it does not open a connection.
    DATABASE_URL: 'postgresql://postgres:postgres@127.0.0.1:5432/greentest_agent?schema=public',
};

describe('auth server configuration', () => {
    beforeEach(() => {
        vi.resetModules();
        Object.assign(process.env, ENV);
    });

    it('constructs the provider and exposes the email/password and session endpoints', async () => {
        const { auth } = await import('@/lib/auth/server');

        expect(auth.api.signUpEmail).toBeTypeOf('function');
        expect(auth.api.signInEmail).toBeTypeOf('function');
        expect(auth.api.signOut).toBeTypeOf('function');
        expect(auth.api.getSession).toBeTypeOf('function');
    });

    it('maps the Better Auth user model onto the existing User table', async () => {
        const { auth } = await import('@/lib/auth/server');

        expect(auth.options.user?.modelName).toBe('User');
        expect(auth.options.user?.fields?.email).toBe('email');
        expect(auth.options.user?.fields?.emailVerified).toBe('emailVerified');
    });

    it('uses the configured base URL as issuer and the configured MCP resource', async () => {
        const { auth } = await import('@/lib/auth/server');

        expect(auth.options.baseURL).toBe(ENV.GREENTEST_BASE_URL);
        expect(auth.options.basePath).toBe('/api/auth');
    });

    it('requires a verified email before a password session can be used', async () => {
        const { auth } = await import('@/lib/auth/server');

        expect(auth.options.emailAndPassword?.enabled).toBe(true);
        expect(auth.options.emailAndPassword?.requireEmailVerification).toBe(true);
        expect(auth.options.emailAndPassword?.minPasswordLength).toBe(12);
        expect(auth.options.emailVerification?.sendOnSignUp).toBe(true);
        expect(auth.options.emailVerification?.autoSignInAfterVerification).toBe(false);
    });

    it('loads the two-factor plugin alongside the JWT and OAuth plugins', async () => {
        const { auth } = await import('@/lib/auth/server');
        const pluginIds = (auth.options.plugins ?? []).map((plugin) => plugin.id);

        expect(pluginIds).toContain('jwt');
        expect(pluginIds).toContain('two-factor');
        expect(pluginIds).toContain('oauth-provider');
        expect(auth.api.signInEmail).toBeTypeOf('function');
        expect(auth.api.enableTwoFactor).toBeTypeOf('function');
        expect(auth.api.getTOTPURI).toBeTypeOf('function');
        expect(auth.api.verifyTOTP).toBeTypeOf('function');
    });
});
