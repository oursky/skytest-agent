import http from 'node:http';
import net from 'node:net';
import type { Duplex } from 'node:stream';
import { timingSafeEqual } from 'node:crypto';
import { createLogger } from '@/lib/core/logger';

const logger = createLogger('runtime:chrome-bridge-proxy');

export interface BridgeAuthProxyOptions {
    listenHost: string;
    listenPort: number;
    upstreamHost: string;
    upstreamPort: number;
    token: string;
    /**
     * Origins the extension may present. The published extension always sends its own
     * socket.io query, but engine.io replaces that query with the URI query, so a
     * `?token=` in the Bridge Server URL does reach this proxy. Pinning the extension
     * origin is a defence in depth layer, not the primary gate.
     */
    allowedExtensionOrigins: string[];
    /** Accept any chrome-extension:// origin. Escape hatch when the unpacked id changes. */
    allowAnyExtensionOrigin: boolean;
    /** When true, a request without the pairing token is rejected even from an extension. */
    requireToken: boolean;
    tokenQueryParam?: string;
}

function safeEquals(left: string, right: string): boolean {
    const leftBuffer = Buffer.from(left);
    const rightBuffer = Buffer.from(right);
    if (leftBuffer.length !== rightBuffer.length) {
        return false;
    }
    return timingSafeEqual(leftBuffer, rightBuffer);
}

function stripToken(url: string, tokenQueryParam: string): string {
    const [path, query] = url.split('?');
    if (!query) {
        return path;
    }
    const params = new URLSearchParams(query);
    params.delete(tokenQueryParam);
    const serialized = params.toString();
    return serialized ? `${path}?${serialized}` : path;
}

/**
 * Authenticating front door for the Midscene bridge server.
 *
 * The upstream bridge server accepts any client whose origin starts with
 * `chrome-extension://` and has no notion of credentials, so it must never be exposed
 * to a network directly. This proxy terminates the public endpoint, checks a shared
 * pairing token, and forwards the raw socket.io traffic to the loopback bridge server.
 * The extension therefore never talks to the bridge server itself.
 */
export class BridgeAuthProxy {
    private readonly options: BridgeAuthProxyOptions;
    private server: http.Server | null = null;

    constructor(options: BridgeAuthProxyOptions) {
        this.options = options;
    }

    private get tokenQueryParam(): string {
        return this.options.tokenQueryParam ?? 'token';
    }

    private extractToken(requestUrl: string | undefined, headers: http.IncomingHttpHeaders): string {
        const headerToken = headers['x-greentest-bridge-token'];
        if (typeof headerToken === 'string' && headerToken.length > 0) {
            return headerToken;
        }
        if (!requestUrl) {
            return '';
        }
        const queryIndex = requestUrl.indexOf('?');
        if (queryIndex === -1) {
            return '';
        }
        return new URLSearchParams(requestUrl.slice(queryIndex + 1)).get(this.tokenQueryParam) ?? '';
    }

    private isAuthorized(request: http.IncomingMessage): boolean {
        const origin = request.headers.origin;
        const token = this.extractToken(request.url, request.headers);

        if (this.options.token && token && safeEquals(token, this.options.token)) {
            return true;
        }

        if (this.options.requireToken) {
            return false;
        }

        if (!origin || !origin.startsWith('chrome-extension://')) {
            return false;
        }

        return this.options.allowAnyExtensionOrigin
            || this.options.allowedExtensionOrigins.length === 0
            || this.options.allowedExtensionOrigins.includes(origin);
    }

    private rejectUnauthorized(socket: Duplex): void {
        socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
        socket.destroy();
    }

    private describeRejection(request: http.IncomingMessage): Record<string, unknown> {
        return {
            origin: request.headers.origin ?? null,
            tokenPresented: this.extractToken(request.url, request.headers).length > 0,
        };
    }

    async start(): Promise<void> {
        if (this.server) {
            return;
        }

        const server = http.createServer((request, response) => {
            if (!this.isAuthorized(request)) {
                logger.warn('Rejected an unauthorized bridge request', this.describeRejection(request));
                response.writeHead(401, { 'content-type': 'text/plain' });
                response.end('Unauthorized');
                return;
            }

            const upstreamRequest = http.request(
                {
                    host: this.options.upstreamHost,
                    port: this.options.upstreamPort,
                    method: request.method,
                    path: stripToken(request.url ?? '/', this.tokenQueryParam),
                    headers: { ...request.headers, host: `${this.options.upstreamHost}:${this.options.upstreamPort}` },
                },
                (upstreamResponse) => {
                    response.writeHead(upstreamResponse.statusCode ?? 502, upstreamResponse.headers);
                    upstreamResponse.pipe(response);
                }
            );

            upstreamRequest.on('error', (error) => {
                logger.warn('Bridge proxy upstream request failed', { error: error.message });
                if (!response.headersSent) {
                    response.writeHead(502, { 'content-type': 'text/plain' });
                }
                response.end('Bridge server unavailable');
            });

            request.pipe(upstreamRequest);
        });

        server.on('upgrade', (request, socket, head) => {
            if (!this.isAuthorized(request)) {
                logger.warn('Rejected an unauthorized bridge handshake', this.describeRejection(request));
                this.rejectUnauthorized(socket);
                return;
            }

            const upstreamSocket = net.connect(this.options.upstreamPort, this.options.upstreamHost, () => {
                const forwardedHeaders = request.rawHeaders.reduce((lines, header, index) => {
                    if (index % 2 === 1) {
                        return lines;
                    }
                    const value = request.rawHeaders[index + 1];
                    if (header.toLowerCase() === 'host') {
                        return lines;
                    }
                    lines.push(`${header}: ${value}`);
                    return lines;
                }, [] as string[]);

                // Each header line is joined with CRLF and the block is terminated by a single
                // empty line. Appending CRLF to the request line as well would emit a blank line
                // that ends the header block, and the upstream would see no headers at all.
                const requestLines = [
                    `GET ${stripToken(request.url ?? '/', this.tokenQueryParam)} HTTP/${request.httpVersion}`,
                    ...forwardedHeaders,
                    `host: ${this.options.upstreamHost}:${this.options.upstreamPort}`,
                ];
                upstreamSocket.write(`${requestLines.join('\r\n')}\r\n\r\n`);
                if (head && head.length > 0) {
                    upstreamSocket.write(head);
                }
                upstreamSocket.pipe(socket);
                socket.pipe(upstreamSocket);
            });

            upstreamSocket.on('error', (error) => {
                logger.warn('Bridge proxy upstream socket failed', { error: error.message });
                socket.destroy();
            });
            socket.on('error', () => {
                upstreamSocket.destroy();
            });
        });

        await new Promise<void>((resolve, reject) => {
            server.once('error', reject);
            server.listen(this.options.listenPort, this.options.listenHost, () => {
                server.removeListener('error', reject);
                resolve();
            });
        });

        this.server = server;
        logger.info('Chrome Bridge proxy listening', {
            host: this.options.listenHost,
            port: this.options.listenPort,
        });
    }

    async stop(): Promise<void> {
        const server = this.server;
        this.server = null;
        if (!server) {
            return;
        }
        await new Promise<void>((resolve) => {
            server.close(() => resolve());
        });
    }
}
