import { beforeEach, describe, expect, it, vi } from 'vitest';

const { sendMail } = vi.hoisted(() => ({ sendMail: vi.fn().mockResolvedValue(undefined) }));

vi.mock('@/lib/mail/send', () => ({ sendMail }));

const ENV = {
    GREENTEST_BASE_URL: 'http://localhost:3000',
    MCP_RESOURCE_URI: 'http://localhost:3000/api/mcp',
    BETTER_AUTH_SECRET: 'test-secret-value-that-is-long-enough-000000',
    DATABASE_URL: 'postgresql://postgres:postgres@127.0.0.1:5432/greentest_agent?schema=public',
};

describe('verification email delivery', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.resetModules();
        Object.assign(process.env, ENV);
    });

    it('routes the verification link through the mail transport', async () => {
        const { auth } = await import('@/lib/auth/server');
        const sendVerificationEmail = auth.options.emailVerification?.sendVerificationEmail;
        expect(sendVerificationEmail).toBeTypeOf('function');

        const data = {
            user: { email: 'new-user@example.com' },
            url: 'https://example.test/api/auth/verify-email?token=token-123',
            token: 'token-123',
        } as Parameters<NonNullable<typeof sendVerificationEmail>>[0];

        await sendVerificationEmail?.(data);

        expect(sendMail).toHaveBeenCalledTimes(1);
        expect(sendMail).toHaveBeenCalledWith(
            expect.objectContaining({
                to: 'new-user@example.com',
                subject: expect.any(String),
                // The link points at the app's own verification page, not at the Better Auth route,
                // so the page can explain the outcome instead of redirecting with nothing.
                text: expect.stringContaining('http://localhost:3000/verify-email?token=token-123'),
            })
        );
    });

    it('does not send the Better Auth API route as the link target', async () => {
        const { auth } = await import('@/lib/auth/server');
        const sendVerificationEmail = auth.options.emailVerification?.sendVerificationEmail;

        const data = {
            user: { email: 'new-user@example.com' },
            url: 'https://example.test/api/auth/verify-email?token=token-123',
            token: 'token-123',
        } as Parameters<NonNullable<typeof sendVerificationEmail>>[0];

        await sendVerificationEmail?.(data);

        expect(sendMail).toHaveBeenCalledWith(
            expect.objectContaining({
                text: expect.not.stringContaining('/api/auth/verify-email'),
            })
        );
    });
});
