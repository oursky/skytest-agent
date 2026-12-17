import { connect as connectTcp, isIP, type Socket } from 'node:net';
import { connect as connectTls, type TLSSocket } from 'node:tls';

export type SmtpStartTlsMode = 'auto' | 'required' | 'off';

export interface SmtpConnectionSettings {
    host: string;
    port: number;
    secure: boolean;
    starttls: SmtpStartTlsMode;
    user: string;
    password: string;
    timeoutMs: number;
}

export interface SmtpEnvelope {
    from: string;
    to: string;
    data: string;
}

interface SmtpReply {
    code: number;
    lines: string[];
}

type SmtpSocket = Socket | TLSSocket;

const EHLO_NAME = 'localhost';

function timeoutError(action: string, timeoutMs: number): Error {
    return new Error(`SMTP timed out after ${timeoutMs}ms ${action}`);
}

export class SmtpConnection {
    private socket: SmtpSocket | null = null;
    private buffer = '';
    private failure: Error | null = null;
    private waiter: (() => void) | null = null;
    private closed = false;

    constructor(private readonly settings: SmtpConnectionSettings) {}

    async send(envelope: SmtpEnvelope): Promise<void> {
        await this.open();
        try {
            this.assert(await this.readReply(), [220], 'greeting');
            const ehlo = await this.command(`EHLO ${EHLO_NAME}`);
            this.assert(ehlo, [250], 'EHLO');
            let capabilities = ehlo.lines.slice(1);

            if (!this.settings.secure && this.settings.starttls !== 'off') {
                const offersStartTls = capabilities.some((line) => /^STARTTLS$/i.test(line.trim()));
                if (!offersStartTls && this.settings.starttls === 'required') {
                    throw new Error('SMTP server does not offer STARTTLS');
                }
                if (offersStartTls) {
                    this.assert(await this.command('STARTTLS'), [220], 'STARTTLS');
                    await this.upgradeToTls();
                    const afterTls = await this.command(`EHLO ${EHLO_NAME}`);
                    this.assert(afterTls, [250], 'EHLO after STARTTLS');
                    capabilities = afterTls.lines.slice(1);
                }
            }

            if (this.settings.user !== '') {
                await this.authenticate(capabilities);
            }

            const from = this.address(envelope.from, 'sender');
            const to = this.address(envelope.to, 'recipient');
            this.assert(await this.command(`MAIL FROM:<${from}>`), [250], 'MAIL FROM');
            this.assert(await this.command(`RCPT TO:<${to}>`), [250, 251], 'RCPT TO');
            this.assert(await this.command('DATA'), [354], 'DATA');
            await this.writeRaw(this.terminatedData(envelope.data));
            this.assert(await this.readReply(), [250], 'DATA body');
        } finally {
            await this.close();
        }
    }

    private async open(): Promise<void> {
        const socket = await this.connect({
            host: this.settings.host,
            port: this.settings.port,
            secure: this.settings.secure,
        });
        this.attach(socket);
    }

    private async connect(options: {
        host: string;
        port: number;
        secure: boolean;
        upgradeFrom?: SmtpSocket;
    }): Promise<SmtpSocket> {
        return await new Promise<SmtpSocket>((resolve, reject) => {
            const servername = isIP(options.host) === 0 ? options.host : undefined;
            const socket = options.upgradeFrom
                ? connectTls({ socket: options.upgradeFrom, servername })
                : options.secure
                  ? connectTls({ host: options.host, port: options.port, servername })
                  : connectTcp({ host: options.host, port: options.port });
            const timer = setTimeout(() => {
                socket.destroy();
                reject(timeoutError(`connecting to ${options.host}:${options.port}`, this.settings.timeoutMs));
            }, this.settings.timeoutMs);
            const onError = (error: Error): void => {
                clearTimeout(timer);
                reject(error);
            };
            const readyEvent = options.secure || options.upgradeFrom ? 'secureConnect' : 'connect';
            socket.once(readyEvent, () => {
                clearTimeout(timer);
                socket.removeListener('error', onError);
                resolve(socket);
            });
            socket.once('error', onError);
        });
    }

    private attach(socket: SmtpSocket): void {
        this.socket = socket;
        this.buffer = '';
        this.failure = null;
        this.closed = false;
        socket.on('data', this.onData);
        socket.on('error', this.onError);
        socket.on('close', this.onClose);
    }

    private async upgradeToTls(): Promise<void> {
        const socket = this.socket;
        if (!socket) {
            throw new Error('SMTP connection is not open');
        }
        socket.removeListener('data', this.onData);
        socket.removeListener('error', this.onError);
        socket.removeListener('close', this.onClose);
        this.socket = null;
        const secured = await this.connect({
            host: this.settings.host,
            port: this.settings.port,
            secure: this.settings.secure,
            upgradeFrom: socket,
        });
        this.attach(secured);
    }

    private async close(): Promise<void> {
        const socket = this.socket;
        if (!socket) {
            return;
        }
        if (!this.closed && !this.failure) {
            try {
                await this.command('QUIT');
            } catch {
                // The transaction is over; a failed QUIT must not mask the outcome of the send.
            }
        }
        this.socket = null;
        socket.removeListener('data', this.onData);
        socket.removeListener('error', this.onError);
        socket.removeListener('close', this.onClose);
        socket.destroy();
    }

    private async authenticate(capabilities: string[]): Promise<void> {
        const authLine = capabilities.find((line) => /^AUTH[ =]/i.test(line.trim()));
        const mechanisms = authLine
            ? authLine
                  .trim()
                  .replace(/^AUTH[ =]/i, '')
                  .toUpperCase()
                  .split(/\s+/)
                  .filter((entry) => entry.length > 0)
            : [];

        if (mechanisms.includes('PLAIN')) {
            const credentials = Buffer.from(
                `\u0000${this.settings.user}\u0000${this.settings.password}`,
                'utf8'
            ).toString('base64');
            this.assert(await this.command(`AUTH PLAIN ${credentials}`), [235], 'AUTH PLAIN');
            return;
        }

        if (mechanisms.includes('LOGIN')) {
            this.assert(await this.command('AUTH LOGIN'), [334], 'AUTH LOGIN');
            this.assert(
                await this.command(Buffer.from(this.settings.user, 'utf8').toString('base64')),
                [334],
                'AUTH LOGIN username'
            );
            this.assert(
                await this.command(Buffer.from(this.settings.password, 'utf8').toString('base64')),
                [235],
                'AUTH LOGIN password'
            );
            return;
        }

        const detail = mechanisms.length > 0 ? ` (${mechanisms.join(', ')})` : '';
        throw new Error(`SMTP server does not offer a supported authentication mechanism${detail}`);
    }

    private async command(line: string): Promise<SmtpReply> {
        await this.writeRaw(`${line}\r\n`);
        return await this.readReply();
    }

    private async readReply(): Promise<SmtpReply> {
        const lines: string[] = [];
        let code = 0;
        for (;;) {
            const line = await this.readLine();
            const match = /^(\d{3})([ -]?)(.*)$/.exec(line);
            if (!match) {
                throw new Error(`Malformed SMTP reply: ${line}`);
            }
            code = Number.parseInt(match[1], 10);
            lines.push(match[3]);
            if (match[2] !== '-') {
                return { code, lines };
            }
        }
    }

    private async readLine(): Promise<string> {
        for (;;) {
            const end = this.buffer.indexOf('\r\n');
            if (end !== -1) {
                const line = this.buffer.slice(0, end);
                this.buffer = this.buffer.slice(end + 2);
                return line;
            }
            // A server that closes right after its final reply still delivered that reply, so the
            // buffer is drained before the close is treated as a failure.
            if (this.failure) {
                throw this.failure;
            }
            await this.waitForData();
        }
    }

    private async waitForData(): Promise<void> {
        await new Promise<void>((resolve, reject) => {
            const timer = setTimeout(() => {
                this.waiter = null;
                const error = timeoutError('waiting for a reply', this.settings.timeoutMs);
                this.failure ??= error;
                reject(error);
            }, this.settings.timeoutMs);
            this.waiter = () => {
                clearTimeout(timer);
                if (this.failure) {
                    reject(this.failure);
                } else {
                    resolve();
                }
            };
        });
    }

    private async writeRaw(payload: string): Promise<void> {
        const socket = this.socket;
        if (!socket) {
            throw new Error('SMTP connection is not open');
        }
        await new Promise<void>((resolve, reject) => {
            const timer = setTimeout(() => {
                const error = timeoutError('while sending data', this.settings.timeoutMs);
                this.failure ??= error;
                reject(error);
            }, this.settings.timeoutMs);
            socket.write(payload, 'utf8', (error?: Error | null) => {
                clearTimeout(timer);
                if (error) {
                    reject(error);
                } else {
                    resolve();
                }
            });
        });
    }

    private assert(reply: SmtpReply, expected: number[], label: string): void {
        if (!expected.includes(reply.code)) {
            const detail = reply.lines.filter((line) => line !== '').join(' ');
            throw new Error(`SMTP ${label} failed with ${reply.code}${detail ? `: ${detail}` : ''}`);
        }
    }

    private address(value: string, label: string): string {
        const trimmed = value.trim();
        if (trimmed === '' || /[\r\n<>]/.test(trimmed)) {
            throw new Error(`Invalid SMTP ${label} address`);
        }
        return trimmed;
    }

    private terminatedData(data: string): string {
        const normalized = data.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
        const lines = normalized.split('\n');
        if (normalized.endsWith('\n')) {
            lines.pop();
        }
        const stuffed = lines.map((line) => (line.startsWith('.') ? `.${line}` : line)).join('\r\n');
        return `${stuffed}\r\n.\r\n`;
    }

    private flushWaiter(): void {
        const waiter = this.waiter;
        if (!waiter) {
            return;
        }
        this.waiter = null;
        waiter();
    }

    private fail(error: Error): void {
        this.failure ??= error;
        this.flushWaiter();
    }

    private readonly onData = (chunk: Buffer): void => {
        this.buffer += chunk.toString('utf8');
        this.flushWaiter();
    };

    private readonly onError = (error: Error): void => {
        this.fail(error);
    };

    private readonly onClose = (): void => {
        this.closed = true;
        this.fail(new Error('SMTP connection closed unexpectedly'));
    };
}
