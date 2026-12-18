import { describe, expect, it, afterEach } from 'vitest';
import http from 'node:http';
import net from 'node:net';

import { BridgeAuthProxy } from '@/lib/runtime/chrome-bridge/bridge-auth-proxy';
import { buildBridgeEndpoint, buildBridgeHttpEndpoint } from '@/lib/runtime/chrome-bridge/bridge-endpoint';
import { ChromeBridgeError, mapChromeBridgeError } from '@/lib/runtime/chrome-bridge/bridge-errors';

const proxies: BridgeAuthProxy[] = [];
const servers: http.Server[] = [];

afterEach(async () => {
    while (proxies.length > 0) {
        await proxies.pop()?.stop();
    }
    while (servers.length > 0) {
        const server = servers.pop();
        if (!server) {
            continue;
        }
        await new Promise<void>((resolve) => server.close(() => resolve()));
    }
});

async function listenOnFreePort(): Promise<number> {
    const server = http.createServer((_request, response) => {
        response.writeHead(200, { 'content-type': 'text/plain' });
        response.end('upstream');
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    if (!address || typeof address === 'string') {
        throw new Error('Failed to bind upstream test server');
    }
    return address.port;
}

async function request(
    port: number,
    path: string,
    headers: Record<string, string> = {}
): Promise<{ status: number; body: string }> {
    return new Promise((resolve, reject) => {
        const request = http.request(
            { host: '127.0.0.1', port, path, method: 'GET', headers },
            (response) => {
                let body = '';
                response.on('data', (chunk) => {
                    body += chunk;
                });
                response.on('end', () => resolve({ status: response.statusCode ?? 0, body }));
            }
        );
        request.on('error', reject);
        request.end();
    });
}

describe('BridgeAuthProxy', () => {
    it('rejects requests without a valid pairing token', async () => {
        const upstreamPort = await listenOnFreePort();
        const proxy = new BridgeAuthProxy({
            listenHost: '127.0.0.1',
            listenPort: 0,
            upstreamHost: '127.0.0.1',
            upstreamPort,
            token: 'pairing-token',
            allowedExtensionOrigins: ['chrome-extension://runner-extension'],
            allowAnyExtensionOrigin: false,
            requireToken: false,
        });
        proxies.push(proxy);

        await proxy.start();

        const address = (proxy as unknown as { server: http.Server }).server.address();
        if (!address || typeof address === 'string') {
            throw new Error('Proxy did not bind');
        }

        const unauthorized = await request(address.port, '/socket.io/?EIO=4');
        expect(unauthorized.status).toBe(401);

        const wrongToken = await request(address.port, '/socket.io/?EIO=4&token=wrong');
        expect(wrongToken.status).toBe(401);

        const authorized = await request(address.port, '/socket.io/?EIO=4&token=pairing-token');
        expect(authorized.status).toBe(200);
        expect(authorized.body).toBe('upstream');
    });

    it('strips the pairing token before forwarding upstream', async () => {
        const seenUrls: string[] = [];
        const server = http.createServer((request, response) => {
            seenUrls.push(request.url ?? '');
            response.writeHead(200);
            response.end('ok');
        });
        servers.push(server);
        await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
        const address = server.address();
        if (!address || typeof address === 'string') {
            throw new Error('Failed to bind upstream test server');
        }

        const proxy = new BridgeAuthProxy({
            listenHost: '127.0.0.1',
            listenPort: 0,
            upstreamHost: '127.0.0.1',
            upstreamPort: address.port,
            token: 'pairing-token',
            allowedExtensionOrigins: ['chrome-extension://runner-extension'],
            allowAnyExtensionOrigin: false,
            requireToken: false,
        });
        proxies.push(proxy);
        await proxy.start();

        const proxyAddress = (proxy as unknown as { server: http.Server }).server.address();
        if (!proxyAddress || typeof proxyAddress === 'string') {
            throw new Error('Proxy did not bind');
        }

        await request(proxyAddress.port, '/socket.io/?EIO=4&token=pairing-token');

        expect(seenUrls).toHaveLength(1);
        expect(seenUrls[0]).not.toContain('pairing-token');
        expect(seenUrls[0]).toContain('EIO=4');
    });
});

describe('BridgeAuthProxy extension origin gating', () => {
    async function startProxy(requireToken: boolean) {
        const upstreamPort = await listenOnFreePort();
        const proxy = new BridgeAuthProxy({
            listenHost: '127.0.0.1',
            listenPort: 0,
            upstreamHost: '127.0.0.1',
            upstreamPort,
            token: 'pairing-token',
            allowedExtensionOrigins: ['chrome-extension://runner-extension'],
            allowAnyExtensionOrigin: false,
            requireToken,
        });
        proxies.push(proxy);
        await proxy.start();
        const address = (proxy as unknown as { server: http.Server }).server.address();
        if (!address || typeof address === 'string') {
            throw new Error('Proxy did not bind');
        }
        return address.port;
    }

    it('accepts the pinned extension origin without a token', async () => {
        const port = await startProxy(false);
        const response = await request(port, '/socket.io/?EIO=4&transport=websocket', {
            origin: 'chrome-extension://runner-extension',
        });
        expect(response.status).toBe(200);
    });

    it('rejects an unpinned extension origin', async () => {
        const port = await startProxy(false);
        const response = await request(port, '/socket.io/?EIO=4&transport=websocket', {
            origin: 'chrome-extension://someone-else',
        });
        expect(response.status).toBe(401);
    });

    it('rejects a browser origin', async () => {
        const port = await startProxy(false);
        const response = await request(port, '/socket.io/?EIO=4&transport=websocket', {
            origin: 'https://evil.example',
        });
        expect(response.status).toBe(401);
    });

    it('rejects the extension origin when a token is required', async () => {
        const port = await startProxy(true);
        const response = await request(port, '/socket.io/?EIO=4&transport=websocket', {
            origin: 'chrome-extension://runner-extension',
        });
        expect(response.status).toBe(401);
    });
});

describe('BridgeAuthProxy token gating', () => {
    async function startProxy(requireToken: boolean) {
        const upstreamPort = await listenOnFreePort();
        const proxy = new BridgeAuthProxy({
            listenHost: '127.0.0.1',
            listenPort: 0,
            upstreamHost: '127.0.0.1',
            upstreamPort,
            token: 'pairing-token',
            allowedExtensionOrigins: ['chrome-extension://runner-extension'],
            allowAnyExtensionOrigin: false,
            requireToken,
        });
        proxies.push(proxy);
        await proxy.start();
        const address = (proxy as unknown as { server: http.Server }).server.address();
        if (!address || typeof address === 'string') {
            throw new Error('Proxy did not bind');
        }
        return address.port;
    }

    it('accepts the pairing token from the extension origin', async () => {
        const port = await startProxy(true);
        const response = await request(port, '/socket.io/?EIO=4&transport=websocket&token=pairing-token', {
            origin: 'chrome-extension://runner-extension',
        });
        expect(response.status).toBe(200);
    });

    it('accepts the pairing token with the header the proxy prefers', async () => {
        const port = await startProxy(true);
        const response = await request(port, '/socket.io/?EIO=4&transport=websocket', {
            origin: 'chrome-extension://runner-extension',
            'x-greentest-bridge-token': 'pairing-token',
        });
        expect(response.status).toBe(200);
    });

    it('rejects a forged extension origin that carries no token', async () => {
        const port = await startProxy(true);
        const response = await request(port, '/socket.io/?EIO=4&transport=websocket', {
            origin: 'chrome-extension://runner-extension',
        });
        expect(response.status).toBe(401);
    });

    it('rejects a wrong token even from the pinned extension origin', async () => {
        const port = await startProxy(true);
        const response = await request(port, '/socket.io/?EIO=4&transport=websocket&token=wrong-token', {
            origin: 'chrome-extension://runner-extension',
        });
        expect(response.status).toBe(401);
    });

    it('rejects a wrong token from a browser origin', async () => {
        const port = await startProxy(true);
        const response = await request(port, '/socket.io/?EIO=4&transport=websocket&token=wrong-token', {
            origin: 'https://evil.example',
        });
        expect(response.status).toBe(401);
    });

    it('accepts the token from a browser origin once the token matches', async () => {
        const port = await startProxy(true);
        const response = await request(port, '/socket.io/?EIO=4&transport=websocket&token=pairing-token', {
            origin: 'https://evil.example',
        });
        expect(response.status).toBe(200);
    });
});

describe('BridgeAuthProxy upgrade forwarding', () => {
    it('forwards a well formed websocket handshake upstream', async () => {
        const received: string[] = [];
        const upstream = net.createServer((socket) => {
            socket.once('data', (chunk) => {
                received.push(chunk.toString('utf8'));
                socket.end(
                    'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n'
                );
            });
        });
        servers.push(upstream as unknown as http.Server);
        await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', () => resolve()));
        const upstreamAddress = upstream.address();
        if (!upstreamAddress || typeof upstreamAddress === 'string') {
            throw new Error('Upstream did not bind');
        }

        const proxy = new BridgeAuthProxy({
            listenHost: '127.0.0.1',
            listenPort: 0,
            upstreamHost: '127.0.0.1',
            upstreamPort: upstreamAddress.port,
            token: 'pairing-token',
            allowedExtensionOrigins: ['chrome-extension://runner-extension'],
            allowAnyExtensionOrigin: false,
            requireToken: false,
        });
        proxies.push(proxy);
        await proxy.start();
        const address = (proxy as unknown as { server: http.Server }).server.address();
        if (!address || typeof address === 'string') {
            throw new Error('Proxy did not bind');
        }

        const client = net.connect(address.port, '127.0.0.1', () => {
            client.write(
                [
                    'GET /socket.io/?version=1.12.8&EIO=4&transport=websocket HTTP/1.1',
                    'host: example.ngrok-free.dev',
                    'origin: chrome-extension://runner-extension',
                    'connection: Upgrade',
                    'upgrade: websocket',
                    'sec-websocket-version: 13',
                    'sec-websocket-key: dGhlIHNhbXBsZSBub25jZQ==',
                    '',
                    '',
                ].join('\r\n')
            );
        });
        await new Promise<void>((resolve) => {
            client.on('data', () => resolve());
            client.on('error', () => resolve());
            setTimeout(resolve, 2000);
        });
        client.destroy();

        expect(received).toHaveLength(1);
        const raw = received[0];
        const [requestLine, ...rest] = raw.split('\r\n');
        expect(
            requestLine.startsWith('GET /socket.io/?version=1.12.8&EIO=4&transport=websocket HTTP/1.1')
        ).toBe(true);
        expect(rest[0]).toContain('origin: chrome-extension://runner-extension');
        expect(raw).toContain('upgrade: websocket');
        expect(raw).toContain('sec-websocket-key: dGhlIHNhbXBsZSBub25jZQ==');
    });
});

describe('buildBridgeEndpoint', () => {
    it('uses the public URL when the bridge shares a tunnel hostname', () => {
        const endpoint = buildBridgeEndpoint({
            publicHost: '0.0.0.0',
            publicPort: 3766,
            publicUrl: 'wss://unequal-wolf-doorstep.ngrok-free.dev',
            pairingToken: 'pairing-token',
        });
        expect(endpoint).toBe('wss://unequal-wolf-doorstep.ngrok-free.dev/?token=pairing-token');
    });

    it('never puts a port on the public URL, because a tunnel forwards one hostname', () => {
        const endpoint = buildBridgeEndpoint({
            publicHost: '0.0.0.0',
            publicPort: 3766,
            publicUrl: 'wss://tunnel.example.dev',
            pairingToken: 'pairing-token',
        });
        expect(endpoint).not.toContain(':3766');
    });

    it('falls back to the bridge port when no public URL is configured', () => {
        const endpoint = buildBridgeEndpoint({
            publicHost: '10.0.0.5',
            publicPort: 3766,
            publicUrl: '',
            pairingToken: 'pairing-token',
        });
        expect(endpoint).toBe('ws://10.0.0.5:3766/?token=pairing-token');
    });

    it('marks an unknown public host instead of advertising a wildcard', () => {
        const endpoint = buildBridgeEndpoint({
            publicHost: '0.0.0.0',
            publicPort: 3766,
            publicUrl: '',
            pairingToken: 'pairing-token',
        });
        expect(endpoint).toBe('ws://<control-plane-host>:3766/?token=pairing-token');
    });

    it('does not double the slash when the public URL has a trailing one', () => {
        const endpoint = buildBridgeEndpoint({
            publicHost: '0.0.0.0',
            publicPort: 3766,
            publicUrl: 'wss://tunnel.example.dev/',
            pairingToken: 'pairing-token',
        });
        expect(endpoint).toBe('wss://tunnel.example.dev/?token=pairing-token');
    });

    it('gives the HTTP form for probes that do not speak socket.io', () => {
        expect(
            buildBridgeHttpEndpoint({
                publicHost: '0.0.0.0',
                publicPort: 3766,
                publicUrl: 'wss://tunnel.example.dev',
                pairingToken: 'pairing-token',
            })
        ).toBe('https://tunnel.example.dev/?token=pairing-token');
        expect(
            buildBridgeHttpEndpoint({
                publicHost: '10.0.0.5',
                publicPort: 3766,
                publicUrl: '',
                pairingToken: 'pairing-token',
            })
        ).toBe('http://10.0.0.5:3766/?token=pairing-token');
    });
});

describe('mapChromeBridgeError', () => {
    it('maps a missing extension connection', () => {
        const error = mapChromeBridgeError(new Error('no extension connected after 30000ms (no-client-connected)'));
        expect(error).toBeInstanceOf(ChromeBridgeError);
        expect(error.code).toBe('NO_CLIENT_CONNECTED');
    });

    it('maps a denied approval', () => {
        const error = mapChromeBridgeError(new Error('Connection denied by user'));
        expect(error.code).toBe('APPROVAL_DENIED');
    });

    it('maps a bridge call timeout', () => {
        const error = mapChromeBridgeError(new Error('Bridge call timeout after 30000ms: connectNewTabWithUrl'));
        expect(error.code).toBe('BRIDGE_TIMEOUT');
    });

    it('maps a lost connection', () => {
        const error = mapChromeBridgeError(new Error('connection lost: transport close'));
        expect(error.code).toBe('BRIDGE_DISCONNECTED');
    });

    it('explains a dropped connection during pairing as a missed approval', () => {
        const error = mapChromeBridgeError(new Error('Connection lost, reason: client namespace disconnect'), {
            phase: 'connect',
        });
        expect(error.code).toBe('APPROVAL_DENIED');
        expect(error.message).toContain('30 seconds');
    });

    it('keeps a run-time disconnect as a disconnect', () => {
        const error = mapChromeBridgeError(new Error('Connection lost, reason: client namespace disconnect'), {
            phase: 'run',
        });
        expect(error.code).toBe('BRIDGE_DISCONNECTED');
    });

    it('keeps an already mapped error', () => {
        const original = new ChromeBridgeError('disabled', 'BRIDGE_DISABLED');
        expect(mapChromeBridgeError(original)).toBe(original);
    });
});

describe('net import guard', () => {
    it('keeps the net module available for upgrade proxies', () => {
        expect(typeof net.connect).toBe('function');
    });
});
