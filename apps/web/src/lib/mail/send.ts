import { randomUUID } from 'node:crypto';
import { connect as connectTcp } from 'node:net';
import { config } from '@/config/app';
import { SmtpConnection, type SmtpStartTlsMode } from './smtp-client';

export interface MailMessage {
    to: string;
    subject: string;
    text: string;
}

export interface MailSettings {
    host: string;
    port: number;
    secure: boolean;
    starttls: SmtpStartTlsMode;
    user: string;
    password: string;
    from: string;
    timeoutMs: number;
}

const MAIL_TIMEOUT_MS = 10_000;
const MAIL_PROBE_TIMEOUT_MS = 3_000;

export interface MailTransportReadiness {
    ready: boolean;
    reason: string | null;
}

function parseStartTls(raw: string): SmtpStartTlsMode {
    const normalized = raw.trim().toLowerCase();
    if (normalized === 'required' || normalized === 'always') {
        return 'required';
    }
    if (normalized === 'off' || normalized === 'never' || normalized === 'false') {
        return 'off';
    }
    return 'auto';
}

export function resolveMailSettings(
    raw: typeof config.mail = config.mail
): MailSettings {
    return {
        host: raw.host,
        port: raw.port,
        secure: raw.secure,
        starttls: parseStartTls(raw.starttls),
        user: raw.user,
        password: raw.password,
        from: raw.from,
        timeoutMs: MAIL_TIMEOUT_MS,
    };
}

export async function sendMail(message: MailMessage, settings?: MailSettings): Promise<void> {
    const resolved = settings ?? resolveMailSettings();
    if (resolved.host.trim() === '' || resolved.from.trim() === '') {
        throw new Error(
            'Mail transport is not configured: set GREENTEST_MAIL_HOST and GREENTEST_MAIL_FROM'
        );
    }

    const connection = new SmtpConnection({
        host: resolved.host,
        port: resolved.port,
        secure: resolved.secure,
        starttls: resolved.starttls,
        user: resolved.user,
        password: resolved.password,
        timeoutMs: resolved.timeoutMs,
    });

    await connection.send({
        from: resolved.from,
        to: message.to,
        data: buildMessage(resolved.from, message),
    });
}

function probeTcp(host: string, port: number, timeoutMs: number): Promise<void> {
    return new Promise<void>((resolve, reject) => {
        const socket = connectTcp({ host, port });
        const timer = setTimeout(() => {
            socket.destroy();
            reject(new Error(`timed out after ${timeoutMs}ms`));
        }, timeoutMs);
        socket.once('connect', () => {
            clearTimeout(timer);
            socket.destroy();
            resolve();
        });
        socket.once('error', (error) => {
            clearTimeout(timer);
            socket.destroy();
            reject(error);
        });
    });
}

/**
 * Reports whether a verification mail could be delivered right now.
 *
 * Better Auth runs the send callback as a background task and swallows its failure, so a
 * deployment with no working transport would create an account that can never be activated and
 * tell the user nothing. The sign-up and resend routes gate on this instead.
 */
export async function checkMailTransportReady(settings?: MailSettings): Promise<MailTransportReadiness> {
    const resolved = settings ?? resolveMailSettings();
    if (resolved.host.trim() === '' || resolved.from.trim() === '') {
        return {
            ready: false,
            reason: 'Mail transport is not configured: set GREENTEST_MAIL_HOST and GREENTEST_MAIL_FROM',
        };
    }

    try {
        await probeTcp(resolved.host, resolved.port, MAIL_PROBE_TIMEOUT_MS);
    } catch {
        return {
            ready: false,
            reason: `Mail transport is unreachable at ${resolved.host}:${resolved.port}`,
        };
    }

    return { ready: true, reason: null };
}

function buildMessage(from: string, message: MailMessage): string {
    const sender = singleLine(from, 'From').trim();
    const recipient = singleLine(message.to, 'To').trim();
    const subject = encodeSubject(singleLine(message.subject, 'Subject'));
    const domain = sender.includes('@') ? sender.slice(sender.lastIndexOf('@') + 1) : 'greentest.local';
    const headers = [
        `From: ${sender}`,
        `To: ${recipient}`,
        `Subject: ${subject}`,
        `Date: ${new Date().toUTCString()}`,
        `Message-ID: <${randomUUID()}@${domain}>`,
        'MIME-Version: 1.0',
        'Content-Type: text/plain; charset=UTF-8',
        'Content-Transfer-Encoding: 8bit',
    ];

    return `${headers.join('\r\n')}\r\n\r\n${message.text}`;
}

function singleLine(value: string, field: string): string {
    if (/[\r\n]/.test(value)) {
        throw new Error(`Mail ${field} must not contain a line break`);
    }
    return value;
}

function encodeSubject(value: string): string {
    if (/^[\x20-\x7e]*$/.test(value)) {
        return value;
    }
    return `=?UTF-8?B?${Buffer.from(value, 'utf8').toString('base64')}?=`;
}
