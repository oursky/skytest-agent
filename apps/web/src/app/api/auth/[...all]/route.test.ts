import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    checkMailTransportReady: vi.fn(),
    getAllowedLoginEmails: vi.fn(),
}));

vi.mock('@/lib/mail/send', () => ({
    checkMailTransportReady: mocks.checkMailTransportReady,
}));

vi.mock('@/lib/security/identity-config', () => ({
    getAllowedLoginEmails: mocks.getAllowedLoginEmails,
}));

vi.mock('@/lib/auth/server', () => ({
    auth: { handler: vi.fn() },
}));

const { POST } = await import('@/app/api/auth/[...all]/route');
const { auth } = await import('@/lib/auth/server');

const OWNER_EMAIL = 'owner@example.com';

function authRequest(path: string, body: string): Request {
    return new Request(`http://localhost:3000${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
    });
}

describe('/api/auth/[...all]', () => {
    beforeEach(() => {
        mocks.checkMailTransportReady.mockReset();
        mocks.getAllowedLoginEmails.mockReset();
        (auth.handler as ReturnType<typeof vi.fn>).mockReset();
        mocks.getAllowedLoginEmails.mockReturnValue([]);
        mocks.checkMailTransportReady.mockResolvedValue({ ready: true, reason: null });
        (auth.handler as ReturnType<typeof vi.fn>).mockResolvedValue(
            new Response('{"ok":true}', { status: 200 }),
        );
    });

    it('refuses sign-up when the mail transport is unavailable', async () => {
        mocks.checkMailTransportReady.mockResolvedValue({
            ready: false,
            reason: 'Mail transport is not configured: set GREENTEST_MAIL_HOST and GREENTEST_MAIL_FROM',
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

    it('refuses sign-in for an address outside the allowlist', async () => {
        mocks.getAllowedLoginEmails.mockReturnValue([OWNER_EMAIL]);

        const response = await POST(
            authRequest(
                '/api/auth/sign-in/email',
                JSON.stringify({ email: 'other@example.com', password: 'password-1234' }),
            ),
        );

        expect(response.status).toBe(403);
        await expect(response.json()).resolves.toMatchObject({
            message: expect.any(String),
            code: 'ACCOUNT_NOT_ALLOWED',
        });
        expect(auth.handler).not.toHaveBeenCalled();
    });

    it('refuses sign-up for an address outside the allowlist', async () => {
        mocks.getAllowedLoginEmails.mockReturnValue([OWNER_EMAIL]);

        const response = await POST(
            authRequest(
                '/api/auth/sign-up/email',
                JSON.stringify({ email: 'other@example.com', password: 'password-1234' }),
            ),
        );

        expect(response.status).toBe(403);
        await expect(response.json()).resolves.toMatchObject({ code: 'ACCOUNT_NOT_ALLOWED' });
        expect(auth.handler).not.toHaveBeenCalled();
    });

    it('passes a listed address through to sign-in with its body intact', async () => {
        mocks.getAllowedLoginEmails.mockReturnValue([OWNER_EMAIL]);
        const body = { email: ' Owner@Example.com ', password: 'password-1234' };

        const response = await POST(
            authRequest('/api/auth/sign-in/email', JSON.stringify(body)),
        );

        expect(response.status).toBe(200);
        expect(auth.handler).toHaveBeenCalledTimes(1);
        const forwarded = (auth.handler as ReturnType<typeof vi.fn>).mock.calls[0][0] as Request;
        await expect(forwarded.json()).resolves.toEqual(body);
    });

    it('passes a listed address through to sign-up', async () => {
        mocks.getAllowedLoginEmails.mockReturnValue([OWNER_EMAIL]);

        const response = await POST(
            authRequest(
                '/api/auth/sign-up/email',
                JSON.stringify({ email: OWNER_EMAIL, password: 'password-1234' }),
            ),
        );

        expect(response.status).toBe(200);
        expect(auth.handler).toHaveBeenCalledTimes(1);
    });

    it('does not allowlist-gate the other auth routes', async () => {
        mocks.getAllowedLoginEmails.mockReturnValue([OWNER_EMAIL]);

        const response = await POST(
            authRequest(
                '/api/auth/sign-out',
                JSON.stringify({ email: 'other@example.com' }),
            ),
        );

        expect(response.status).toBe(200);
        expect(auth.handler).toHaveBeenCalledTimes(1);
    });

    it('falls through when the request body is not valid JSON', async () => {
        mocks.getAllowedLoginEmails.mockReturnValue([OWNER_EMAIL]);

        const response = await POST(authRequest('/api/auth/sign-in/email', '{not json'));

        expect(response.status).toBe(200);
        expect(auth.handler).toHaveBeenCalledTimes(1);
    });

    it('falls through when the request body has no string email', async () => {
        mocks.getAllowedLoginEmails.mockReturnValue([OWNER_EMAIL]);

        const response = await POST(
            authRequest(
                '/api/auth/sign-in/email',
                JSON.stringify({ email: 42, password: 'password-1234' }),
            ),
        );

        expect(response.status).toBe(200);
        expect(auth.handler).toHaveBeenCalledTimes(1);
    });
});
