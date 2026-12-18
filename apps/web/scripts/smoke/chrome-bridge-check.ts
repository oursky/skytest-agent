/**
 * Chrome Bridge connectivity check for a runner laptop.
 *
 * Two modes:
 *
 *   probe  — verifies the control plane exposes the authenticated bridge endpoint with the
 *            configured pairing token. Needs no browser; answers "is the door open?".
 *   direct — attaches to the extension on the laptop directly (bypassing the GreenTest proxy)
 *            and runs one AI action plus a screenshot. Answers "does the extension work?"
 *
 * Usage (from a machine that can reach the control plane):
 *   set -a; . ./.env.local; set +a
 *   npx tsx apps/web/scripts/smoke/chrome-bridge-check.ts probe
 *
 * Usage on the laptop, with the extension in Bridge Mode:
 *   npx tsx apps/web/scripts/smoke/chrome-bridge-check.ts direct https://example.com
 *
 * The direct mode binds its own port (3768 by default) and does not require the pairing
 * token, because it talks to the extension without the control plane in the path.
 */

import http from 'node:http';
import https from 'node:https';
import { buildBridgeEndpoint, buildBridgeHttpEndpoint } from '@/lib/runtime/chrome-bridge/bridge-endpoint';

const MODE = process.argv[2] ?? 'probe';
const TARGET_URL = process.argv[3] ?? 'https://example.com';
const DIRECT_PORT = Number.parseInt(process.env.GREENTEST_CHROME_BRIDGE_CHECK_PORT ?? '3768', 10);

function endpointOptions() {
    const host = (process.env.GREENTEST_CHROME_BRIDGE_PUBLIC_HOST ?? '127.0.0.1').trim();
    const port = (process.env.GREENTEST_CHROME_BRIDGE_PUBLIC_PORT ?? '3766').trim();
    const token = (process.env.GREENTEST_CHROME_BRIDGE_PAIRING_TOKEN ?? '').trim();
    return {
        publicHost: host,
        publicPort: Number.parseInt(port, 10),
        publicUrl: (process.env.GREENTEST_CHROME_BRIDGE_PUBLIC_URL ?? '').trim(),
        pairingToken: token,
    };
}

function pairingEndpoint(): string {
    return buildBridgeEndpoint(endpointOptions());
}

function printSetupHints(): void {
    console.log('');
    console.log('On the runner laptop:');
    console.log('  1. Install the version-matched extension: midscene-extension-v<same as @midscene/web>.zip');
    console.log('     from https://github.com/web-infra-dev/midscene/releases');
    console.log('  2. Open the Midscene side panel -> Bridge Mode');
    console.log(`  3. Press Stop first. The Bridge Server URL field is disabled while Bridge Mode runs.`);
    console.log(`     Then set Bridge Server URL: ${pairingEndpoint()}`);
    console.log('  4. Start Bridge Mode, then approve the connection prompt when a run starts.');
    console.log('');
}

function probe(): Promise<void> {
    const options = endpointOptions();
    const endpoint = buildBridgeEndpoint(options);
    const token = (process.env.GREENTEST_CHROME_BRIDGE_PAIRING_TOKEN ?? '').trim();
    const httpEndpoint = new URL(buildBridgeHttpEndpoint(options));
    const probeHost = options.publicUrl ? httpEndpoint.hostname : options.publicHost === '0.0.0.0' ? '127.0.0.1' : options.publicHost;
    const probePort = options.publicUrl ? Number.parseInt(httpEndpoint.port || '443', 10) : options.publicPort;
    const isTls = options.publicUrl ? httpEndpoint.protocol === 'https:' : false;

    console.log(`Probing ${endpoint.replace(/token=.*/, 'token=<redacted>')}`);

    if (!token) {
        console.error('GREENTEST_CHROME_BRIDGE_PAIRING_TOKEN is not set; the endpoint will reject every client.');
        printSetupHints();
        process.exitCode = 1;
        return Promise.resolve();
    }

    const request = (path: string, origin?: string): Promise<number> =>
        new Promise((resolve, reject) => {
            const transport = isTls ? https : http;
            const req = transport.request(
                { host: probeHost, port: probePort, path, method: 'GET', headers: origin ? { origin } : {} },
                (response) => {
                response.resume();
                resolve(response.statusCode ?? 0);
                }
            );
            req.on('error', reject);
            req.end();
        });

    const extensionIds = (process.env.GREENTEST_CHROME_BRIDGE_ALLOWED_EXTENSION_IDS ?? '')
        .split(',')
        .map((id) => id.trim())
        .filter((id) => id.length > 0);

    const requireToken = (process.env.GREENTEST_CHROME_BRIDGE_REQUIRE_TOKEN ?? 'true') !== 'false';

    const requestWithToken = (path: string, origin?: string): Promise<number> =>
        request(`${path}${path.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`, origin);

    const pollingPath = '/socket.io/?EIO=4&transport=polling';

    // 200 means the upstream bridge server answered, 502 means the proxy accepted the
    // request but no run had bound the upstream yet. Both prove the gate let it through.
    const accepted = (status: number): boolean => status === 200 || status === 502;
    const meaning = (status: number): string =>
        status === 200
            ? 'the upstream bridge server answered'
            : status === 502
              ? 'accepted, the upstream binds when a run starts'
              : 'NOT accepted';

    return request(pollingPath)
        .then(async (unauthenticated) => {
            console.log(`  no origin       -> HTTP ${unauthenticated} (expected 401)`);
            const authenticated = await requestWithToken(pollingPath);
            console.log(`  token in query  -> HTTP ${authenticated} (${meaning(authenticated)})`);
            if (!accepted(authenticated)) {
                console.error('The token was not accepted. Check GREENTEST_CHROME_BRIDGE_PAIRING_TOKEN on both sides.');
                process.exitCode = 1;
            }
            if (extensionIds.length > 0) {
                const pinnedOrigin = `chrome-extension://${extensionIds[0]}`;
                const asExtension = await requestWithToken(pollingPath, pinnedOrigin);
                console.log(`  pinned extension -> HTTP ${asExtension} (${meaning(asExtension)})`);
                const extensionWithoutToken = await request(pollingPath, pinnedOrigin);
                const extensionWithoutTokenMeaning = requireToken
                    ? 'expected 401, the Origin header alone is not a credential'
                    : 'expected 200, the Origin header is accepted while the token is not required';
                console.log(`  extension, no token -> HTTP ${extensionWithoutToken} (${extensionWithoutTokenMeaning})`);
                if (requireToken && extensionWithoutToken !== 401) {
                    console.error('A tokenless extension request was accepted. The Origin header is forgeable.');
                    process.exitCode = 1;
                }
            }
            const wrongExtension = await requestWithToken(pollingPath, 'chrome-extension://wrong-extension');
            console.log(`  wrong extension  -> HTTP ${wrongExtension} (token wins over the Origin header)`);
            if (unauthenticated !== 401) {
                console.error('The endpoint answered without an origin. Do not expose it before fixing the bridge gate.');
                process.exitCode = 1;
            }
        })
        .catch((error: unknown) => {
            const message = error instanceof Error ? error.message : String(error);
            console.error(`Could not reach the bridge endpoint: ${message}`);
            console.error('Is the control plane running with GREENTEST_CHROME_BRIDGE_ENABLED=true?');
            printSetupHints();
            process.exitCode = 1;
        });
}

async function direct(): Promise<void> {
    const { AgentOverChromeBridge } = await import('@midscene/web/bridge-mode');

    console.log(`Attaching to the extension on ws://127.0.0.1:${DIRECT_PORT} (approve the prompt in Chrome).`);

    const agent = new AgentOverChromeBridge({
        host: '127.0.0.1',
        port: DIRECT_PORT,
        closeConflictServer: true,
        closeNewTabsAfterDisconnect: true,
        enableWaterFlowAnimation: false,
        serverListeningTimeout: 120_000,
    });

    try {
        await agent.connectNewTabWithUrl(TARGET_URL, { timeout: 120_000 });
        console.log('Connected. Opening a tab on the laptop...');

        const screenshot = await agent.page.screenshotBase64();
        console.log(`Screenshot received (${Math.round(screenshot.length / 1024)} KB base64).`);

        try {
            const answer = await agent.aiQuery('What is the page title? Answer with the title only.');
            console.log(`aiQuery answered: ${String(answer)}`);
            console.log('Bridge check passed: the extension drives the browser and the model config works.');
        } catch (error: unknown) {
            const message = error instanceof Error ? error.message : String(error);
            console.log(`Browser control works, but the AI call failed: ${message}`);
            console.log('Set MIDSCENE_MODEL_* (or run through GreenTest) to check model configuration.');
        }
    } finally {
        await agent.destroy(true).catch(() => undefined);
    }
}

/**
 * Checks the endpoint from wherever this runs, which is the point: the runner laptop
 * runs it to find out whether the failure is the network or the endpoint.
 */
function remote(): Promise<void> {
    const options = endpointOptions();
    const endpoint = buildBridgeEndpoint(options);

    if (!options.publicUrl) {
        console.error('GREENTEST_CHROME_BRIDGE_PUBLIC_URL is not set, so there is no public endpoint to check.');
        console.error('Set it to the tunnel URL, without a port, on the control plane.');
        process.exitCode = 1;
        return Promise.resolve();
    }

    console.log(`Checking the public bridge endpoint from this machine.`);
    console.log(`  ${endpoint.replace(/token=.*/, 'token=<redacted>')}`);
    console.log('');

    return probe().then(() => {
        console.log('');
        console.log('If every line above behaved as expected, the network and the token are fine.');
        console.log('Set the same URL as the Bridge Server URL in the extension, pressing Stop first.');
    });
}

const main = MODE === 'direct' ? direct : MODE === 'remote' ? remote : probe;
main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
});
