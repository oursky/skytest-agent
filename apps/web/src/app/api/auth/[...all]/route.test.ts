import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    checkMailTransportReady: vi.fn(),
}));

vi.mock('@/lib/mail/send', () => ({
    checkMailTransportReady: mocks.checkMailTransportReady,
}));

vi.mock('@/lib/auth/server', () => ({
    auth: { handler: vi.fn() },
}));

const { POST } = await import('@/app/api/auth/[...all]/route');
const { auth } = await import('@/lib/auth/server');

describe('/api/auth/[...all]', () => {
    beforeEach(() => {
        mocks.checkMailTransportReady.mockReset();
        (auth.handler as ReturnType<typeof vi.fn>).mockReset();
        mocks.checkMailTransportReady.mockResolvedValue({ ready: true, reason: null });
        (auth.handler as ReturnType<typeof vi.fn>).mockResolvedValue(
            new Response('{"ok":true}', { status: 200 }),
        );
    });

    it('refuses sign-up when the mail transport is unavailable', async () => {
        mocks.checkMailTransportReady.mockResolvedValue({
            ready: false,
            reason: 'Mail transport is not configured: set SKYTEST_MAIL_HOST and SKYTEST_MAIL_FROM',
        });

        const response = await POST(
            new Request('http://localhost:3000/api/auth/sign-up/email', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ email: 'a@example.com', password: 'password-1234' }),
            }),
        );

        expect(response.status).toBe(503);
        await expect(response.json()).resolves.toMatchObject({
            code: 'MAIL_TRANSPORT_UNAVAILABLE',
        });
        expect(auth.handler).not.toHaveBeenCalled();
    });

    it('refuses a resend when the mail transport is unavailable', async () => {
        mocks.checkMailTransportReady.mockResolvedValue({
            ready: false,
            reason: 'Mail transport is unreachable at 127.0.0.1:25',
        });

        const response = await POST(
            new Request('http://localhost:3000/api/auth/send-verification-email', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ email: 'a@example.com' }),
            }),
        );

        expect(response.status).toBe(503);
        expect(auth.handler).not.toHaveBeenCalled();
    });

    it('passes sign-up through when the mail transport is ready', async () => {
        const response = await POST(
            new Request('http://localhost:3000/api/auth/sign-up/email', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ email: 'a@example.com', password: 'password-1234' }),
            }),
        );

        expect(response.status).toBe(200);
        expect(mocks.checkMailTransportReady).toHaveBeenCalledTimes(1);
        expect(auth.handler).toHaveBeenCalledTimes(1);
    });

    it('does not gate the other auth routes', async () => {
        const response = await POST(
            new Request('http://localhost:3000/api/auth/sign-in/email', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ email: 'a@example.com', password: 'password-1234' }),
            }),
        );

        expect(response.status).toBe(200);
        expect(mocks.checkMailTransportReady).not.toHaveBeenCalled();
        expect(auth.handler).toHaveBeenCalledTimes(1);
    });
});
