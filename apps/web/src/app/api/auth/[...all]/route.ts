import { toNextJsHandler } from 'better-auth/next-js';
import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth/server';
import { checkMailTransportReady } from '@/lib/mail/send';

const authHandler = toNextJsHandler(auth);

const MAIL_GATED_PATHS = new Set([
    '/api/auth/sign-up/email',
    '/api/auth/send-verification-email',
]);

export async function POST(request: Request) {
    if (MAIL_GATED_PATHS.has(new URL(request.url).pathname)) {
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
