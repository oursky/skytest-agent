import { toNextJsHandler } from 'better-auth/next-js';
import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth/server';
import { checkMailTransportReady } from '@/lib/mail/send';
import { getAllowedLoginEmails } from '@/lib/security/identity-config';

const authHandler = toNextJsHandler(auth);

const MAIL_GATED_PATHS = new Set([
    '/api/auth/sign-up/email',
    '/api/auth/send-verification-email',
]);

const ACCOUNT_GATED_PATHS = new Set([
    '/api/auth/sign-in/email',
    '/api/auth/sign-up/email',
]);

const ACCOUNT_NOT_ALLOWED_MESSAGE = 'This account is not allowed to sign in on this deployment';

async function readRequestEmail(request: Request): Promise<string | null> {
    try {
        const body: unknown = await request.clone().json();
        if (body === null || typeof body !== 'object' || !('email' in body)) {
            return null;
        }
        const { email } = body as { email?: unknown };
        return typeof email === 'string' ? email : null;
    } catch {
        return null;
    }
}

async function isAccountAllowed(request: Request): Promise<boolean> {
    const allowedEmails = getAllowedLoginEmails();
    if (allowedEmails.length === 0) {
        return true;
    }

    const email = await readRequestEmail(request);
    if (email === null) {
        return true;
    }

    return allowedEmails.includes(email.trim().toLowerCase());
}

export async function POST(request: Request) {
    const { pathname } = new URL(request.url);

    if (ACCOUNT_GATED_PATHS.has(pathname) && !(await isAccountAllowed(request))) {
        return NextResponse.json(
            { message: ACCOUNT_NOT_ALLOWED_MESSAGE, code: 'ACCOUNT_NOT_ALLOWED' },
            { status: 403 },
        );
    }

    if (MAIL_GATED_PATHS.has(pathname)) {
        const readiness = await checkMailTransportReady();
        if (!readiness.ready) {
            return NextResponse.json(
                { message: readiness.reason, code: 'MAIL_TRANSPORT_UNAVAILABLE' },
                { status: 503 },
            );
        }
    }

    return authHandler.POST(request);
}

export const GET = authHandler.GET;
