import { createServer, type AddressInfo, type Socket } from 'node:net';
import { describe, expect, it } from 'vitest';
import { sendMail, type MailSettings } from '@/lib/mail/send';

interface FakeSmtpOptions {
    auth?: boolean;
    rejectAuth?: boolean;
}

interface FakeSmtpServer {
    port: number;
    commands: string[];
    messages: string[];
    close: () => Promise<void>;
}

async function startFakeSmtpServer(options: FakeSmtpOptions = {}): Promise<FakeSmtpServer> {
    const commands: string[] = [];
    const messages: string[] = [];
    const sockets = new Set<Socket>();

    const server = createServer((socket) => {
        sockets.add(socket);
        socket.setEncoding('utf8');
        let buffer = '';
        let inData = false;
        let dataLines: string[] = [];
        let loginStage = 0;

        const reply = (lines: string[]): void => {
            socket.write(`${lines.join('\r\n')}\r\n`);
        };

        socket.write('220 fake.smtp.test ESMTP\r\n');

        const handleLine = (line: string): void => {
            if (inData) {
                if (line === '.') {
                    inData = false;
                    messages.push(dataLines.join('\r\n'));
                    dataLines = [];
                    reply(['250 2.0.0 queued']);
                } else {
                    dataLines.push(line.startsWith('..') ? line.slice(1) : line);
                }
                return;
            }

            commands.push(line);
            const upper = line.toUpperCase();

            if (loginStage === 1) {
                loginStage = 2;
                reply(['334 UGFzc3dvcmQ6']);
                return;
            }
            if (loginStage === 2) {
                loginStage = 0;
                reply([options.rejectAuth ? '535 5.7.8 Authentication credentials invalid' : '235 2.7.0 Authentication successful']);
                return;
            }
            if (upper.startsWith('EHLO')) {
                const entries = ['fake.smtp.test', 'SIZE 1048576', options.auth ? 'AUTH PLAIN LOGIN' : 'HELP'];
                reply(
                    entries.map((entry, index) => {
                        const separator = index === entries.length - 1 ? ' ' : '-';
                        return `250${separator}${entry}`;
                    })
                );
                return;
            }
            if (upper.startsWith('MAIL FROM:')) {
                reply(['250 2.1.0 sender ok']);
                return;
            }
            if (upper.startsWith('RCPT TO:')) {
                reply(['250 2.1.5 recipient ok']);
                return;
            }
            if (upper === 'DATA') {
                inData = true;
                reply(['354 End data with <CR><LF>.<CR><LF>']);
                return;
            }
            if (upper.startsWith('AUTH PLAIN')) {
                reply([options.rejectAuth ? '535 5.7.8 Authentication credentials invalid' : '235 2.7.0 Authentication successful']);
                return;
            }
            if (upper === 'AUTH LOGIN') {
                loginStage = 1;
                reply(['334 VXNlcm5hbWU6']);
                return;
            }
            if (upper === 'QUIT') {
                reply(['221 2.0.0 bye']);
                socket.end();
                return;
            }
            reply(['500 5.5.1 unrecognized command']);
        };

        socket.on('data', (chunk: string) => {
            buffer += chunk;
            let index = buffer.indexOf('\r\n');
            while (index !== -1) {
                const line = buffer.slice(0, index);
                buffer = buffer.slice(index + 2);
                handleLine(line);
                index = buffer.indexOf('\r\n');
            }
        });
    });

    await new Promise<void>((resolve) => {
        server.listen(0, '127.0.0.1', () => resolve());
    });
    const address = server.address() as AddressInfo;

    return {
        port: address.port,
        commands,
        messages,
        close: async () => {
            for (const socket of sockets) {
                socket.destroy();
            }
            await new Promise<void>((resolve) => {
                server.close(() => resolve());
            });
        },
    };
}

function mailSettings(port: number, overrides: Partial<MailSettings> = {}): MailSettings {
    return {
        host: '127.0.0.1',
        port,
        secure: false,
        starttls: 'off',
        user: '',
        password: '',
        from: 'sender@example.com',
        timeoutMs: 2_000,
        ...overrides,
    };
}

describe('SMTP transport', () => {
    it('delivers a message through a loopback SMTP server', async () => {
        const server = await startFakeSmtpServer();
        try {
            await sendMail(
                {
                    to: 'recipient@example.com',
                    subject: 'Verify your GreenTest email address',
                    text: 'Confirm this address: https://example.test/verify-email?token=abc',
                },
                mailSettings(server.port)
            );

            expect(server.messages).toHaveLength(1);
            const delivered = server.messages[0];
            expect(delivered).toContain('From: sender@example.com');
            expect(delivered).toContain('To: recipient@example.com');
            expect(delivered).toContain('Subject: Verify your GreenTest email address');
            expect(delivered).toContain('https://example.test/verify-email?token=abc');
            expect(server.commands).toContain('MAIL FROM:<sender@example.com>');
            expect(server.commands).toContain('RCPT TO:<recipient@example.com>');
            expect(server.commands.at(-1)).toBe('QUIT');
        } finally {
            await server.close();
        }
    });

    it('surfaces an authentication failure as an error', async () => {
        const server = await startFakeSmtpServer({ auth: true, rejectAuth: true });
        try {
            await expect(
                sendMail(
                    { to: 'recipient@example.com', subject: 'Hi', text: 'body' },
                    mailSettings(server.port, { user: 'greentest', password: 'wrong-password' })
                )
            ).rejects.toThrow(/AUTH PLAIN failed with 535/);
        } finally {
            await server.close();
        }
    });

    it('refuses to send when the transport is not configured', async () => {
        await expect(
            sendMail(
                { to: 'recipient@example.com', subject: 'Hi', text: 'body' },
                mailSettings(0, { from: '' })
            )
        ).rejects.toThrow(/not configured/);
    });

    it('rejects when STARTTLS is required but the server does not offer it', async () => {
        const server = await startFakeSmtpServer();
        try {
            await expect(
                sendMail(
                    { to: 'recipient@example.com', subject: 'Hi', text: 'body' },
                    mailSettings(server.port, { starttls: 'required' })
                )
            ).rejects.toThrow(/STARTTLS/);
        } finally {
            await server.close();
        }
    });
});
