/**
 * End-to-end check of the authentication surface against a running app.
 *
 * Covers the two things unit tests cannot: that a real issued JWT authenticates the API, and that
 * two accounts stay isolated. Also exercises the two verification paths, which differ only by the
 * audience they accept.
 *
 * Requires the app and its database to be running:
 *   npm run dev
 *   npm run smoke:auth
 */

import { config as loadEnv } from 'dotenv';

// The verification helper reuses the app's auth server, which reads the same environment.
loadEnv({ path: new URL('../../../../.env.local', import.meta.url).pathname });

const BASE_URL = (process.env.SKYTEST_BASE_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
const MCP_RESOURCE_URI = process.env.MCP_RESOURCE_URI ?? `${BASE_URL}/api/mcp`;
const PASSWORD = 'Smoke-password-1';
const RUN = `${Date.now()}`;

const failures: string[] = [];

const RATE_LIMIT_WINDOW_MS = 10_000;
const RATE_LIMIT_MAX_REQUESTS = 3;
const RATE_LIMIT_SAFETY_MS = 1_000;
const requestHistory = new Map<string, { count: number; lastAt: number }>();

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

// Better Auth allows three requests per client IP per path in a ten second window and resets that
// window from the last request it accepted. Mirror the accounting so no call spends a 429.
async function pace(path: string): Promise<void> {
    const now = Date.now();
    const history = requestHistory.get(path);
    if (!history || now - history.lastAt >= RATE_LIMIT_WINDOW_MS) {
        requestHistory.set(path, { count: 1, lastAt: now });
        return;
    }
    if (history.count >= RATE_LIMIT_MAX_REQUESTS) {
        await sleep(history.lastAt + RATE_LIMIT_WINDOW_MS - now + RATE_LIMIT_SAFETY_MS);
        requestHistory.set(path, { count: 1, lastAt: Date.now() });
        return;
    }
    requestHistory.set(path, { count: history.count + 1, lastAt: now });
}

function check(condition: boolean, message: string): void {
    if (!condition) {
        failures.push(message);
        console.error(`  FAIL ${message}`);
        return;
    }
    console.log(`  ok   ${message}`);
}

function decodeJwtPart(part: string): Record<string, unknown> {
    const normalized = part.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
    return JSON.parse(Buffer.from(padded, 'base64').toString('utf8')) as Record<string, unknown>;
}

function collectCookies(response: Response): string {
    const setCookies = typeof response.headers.getSetCookie === 'function'
        ? response.headers.getSetCookie()
        : [];

    return setCookies.map((entry) => entry.split(';')[0]).join('; ');
}

async function readJson(response: Response): Promise<unknown> {
    const text = await response.text();
    try {
        return JSON.parse(text) as unknown;
    } catch {
        return text;
    }
}

interface EmailVerificationStore {
    internalAdapter: {
        updateUserByEmail(email: string, data: { emailVerified: boolean }): Promise<unknown>;
    };
}

async function markEmailVerified(email: string): Promise<void> {
    // Imported after loadEnv so the auth server reads the environment it needs.
    const { auth } = await import('@/lib/auth/server');
    const context = await auth.$context as unknown as EmailVerificationStore;
    await context.internalAdapter.updateUserByEmail(email, { emailVerified: true });
}

async function postAuth(path: string, body: unknown): Promise<Response> {
    for (let attempt = 0; ; attempt += 1) {
        await pace(path);
        const response = await fetch(`${BASE_URL}/api/auth${path}`, {
            method: 'POST',
            // The auth provider rejects state-changing requests that carry no Origin, so a
            // server-side caller has to set the one a browser would send.
            headers: { 'Content-Type': 'application/json', Origin: BASE_URL },
            body: JSON.stringify(body),
        });
        if (response.status !== 429 || attempt > 0) {
            return response;
        }
        // A previous run can still hold the server's per-IP window; wait out the advertised delay.
        requestHistory.delete(path);
        const retryAfter = Number(response.headers.get('x-retry-after') ?? '10');
        await sleep((Number.isFinite(retryAfter) ? retryAfter : 10) * 1000 + RATE_LIMIT_SAFETY_MS);
    }
}

async function signUp(email: string, name: string): Promise<{ cookie: string }> {
    const response = await postAuth('/sign-up/email', { email, password: PASSWORD, name });
    if (!response.ok) {
        throw new Error(`sign-up failed for ${email}: ${response.status} ${await response.text()}`);
    }

    return { cookie: collectCookies(response) };
}

async function signIn(email: string): Promise<{ cookie: string }> {
    const response = await postAuth('/sign-in/email', { email, password: PASSWORD });
    if (!response.ok) {
        throw new Error(`sign-in failed for ${email}: ${response.status} ${await response.text()}`);
    }

    return { cookie: collectCookies(response) };
}

async function readToken(cookie: string): Promise<string> {
    const response = await fetch(`${BASE_URL}/api/auth/token`, { headers: { Cookie: cookie } });
    if (!response.ok) {
        throw new Error(`token endpoint failed: ${response.status} ${await response.text()}`);
    }

    const body = await readJson(response) as { token?: unknown };
    if (typeof body.token !== 'string' || body.token.length === 0) {
        throw new Error('token endpoint returned no token');
    }

    return body.token;
}

function authed(token: string): HeadersInit {
    return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Origin: BASE_URL };
}

async function listTeams(token: string): Promise<Array<{ id: string; name: string; role: string }>> {
    const response = await fetch(`${BASE_URL}/api/teams`, { headers: authed(token) });
    if (!response.ok) {
        throw new Error(`GET /api/teams failed: ${response.status} ${await response.text()}`);
    }
    return await readJson(response) as Array<{ id: string; name: string; role: string }>;
}

async function main() {
    console.log(`auth smoke against ${BASE_URL} (run ${RUN})`);

    console.log('\n[1] unauthenticated access is rejected');
    const anonymous = await fetch(`${BASE_URL}/api/health/live`);
    check(anonymous.ok, 'health endpoint reachable');
    const noToken = await fetch(`${BASE_URL}/api/teams`);
    check(noToken.status === 401, `GET /api/teams without a token returns 401 (got ${noToken.status})`);

    console.log('\n[2] two accounts can register');
    const emailA = `smoke-a-${RUN}@example.invalid`;
    const emailB = `smoke-b-${RUN}@example.invalid`;
    const aliceSignUp = await signUp(emailA, 'Smoke Alice');
    const bobSignUp = await signUp(emailB, 'Smoke Bob');
    check(aliceSignUp.cookie.length === 0, 'sign-up set no session cookie');
    check(bobSignUp.cookie.length === 0, 'second sign-up set no session cookie');
    await markEmailVerified(emailA);
    await markEmailVerified(emailB);
    const alice = await signIn(emailA);
    const bob = await signIn(emailB);
    check(alice.cookie.length > 0, 'first account signs in after verification');
    check(bob.cookie.length > 0, 'second account signs in after verification');

    console.log('\n[3] issued tokens carry the expected claims');
    const tokenA = await readToken(alice.cookie);
    const tokenB = await readToken(bob.cookie);
    const [headerB64, payloadB64] = tokenA.split('.');
    const header = decodeJwtPart(headerB64);
    const payload = decodeJwtPart(payloadB64);
    check(header.alg === 'EdDSA', `token is signed with EdDSA (got ${String(header.alg)})`);
    check(payload.iss === BASE_URL, `issuer is ${BASE_URL}`);
    check(payload.aud === BASE_URL, `audience is ${BASE_URL}`);
    check(typeof payload.sub === 'string' && payload.sub.length > 0, 'subject is present');
    check(typeof payload.exp === 'number', 'expiry is present');

    console.log('\n[4] each account is authenticated independently');
    check((await listTeams(tokenA)).length === 0, 'first account starts with no teams');
    check((await listTeams(tokenB)).length === 0, 'second account starts with no teams');

    const created = await fetch(`${BASE_URL}/api/teams`, {
        method: 'POST',
        headers: authed(tokenA),
        body: JSON.stringify({ name: `Smoke Team ${RUN}` }),
    });
    check(created.status === 201, `POST /api/teams returns 201 (got ${created.status})`);
    const createdTeam = await readJson(created) as { id?: unknown };
    const teamId = typeof createdTeam.id === 'string' ? createdTeam.id : '';
    check(teamId.length > 0, 'team id is returned');

    check((await listTeams(tokenA)).length === 1, 'creator sees the new team');
    check((await listTeams(tokenB)).length === 0, 'other account cannot see it');

    console.log('\n[5] the two verification paths reject each other');
    const mcpWithSessionToken = await fetch(`${BASE_URL}/api/mcp`, {
        method: 'POST',
        headers: authed(tokenA),
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    const mcpBody = await readJson(mcpWithSessionToken) as { error?: unknown; error_description?: unknown };
    check(
        mcpWithSessionToken.status === 401 && mcpBody.error === 'invalid_token',
        `session JWT is rejected by MCP on audience (got ${mcpWithSessionToken.status} ${String(mcpBody.error)})`
    );

    console.log('\n[6] OAuth discovery is published at the issuer root');
    for (const path of ['/.well-known/openid-configuration', '/.well-known/oauth-authorization-server']) {
        const response = await fetch(`${BASE_URL}${path}`);
        check(response.ok, `${path} returns 200 (got ${response.status})`);
    }
    const discovery = await readJson(await fetch(`${BASE_URL}/.well-known/openid-configuration`)) as {
        issuer?: unknown;
        scopes_supported?: unknown;
    };
    check(discovery.issuer === BASE_URL, 'discovery issuer matches the token issuer');
    check(
        Array.isArray(discovery.scopes_supported) && discovery.scopes_supported.includes('read:tools'),
        'discovery advertises the tool scopes'
    );
    const resourceMetadata = await fetch(`${BASE_URL}/.well-known/oauth-protected-resource${new URL(MCP_RESOURCE_URI).pathname}`);
    check(resourceMetadata.ok, `protected resource metadata returns 200 (got ${resourceMetadata.status})`);

    console.log('\n[7] an invited email is linked on first authenticated request');
    const emailC = `smoke-c-${RUN}@example.invalid`;
    const invite = await fetch(`${BASE_URL}/api/teams/${teamId}/members`, {
        method: 'POST',
        headers: authed(tokenA),
        body: JSON.stringify({ email: emailC }),
    });
    check(invite.status === 201 || invite.status === 200, `invite returns success (got ${invite.status})`);

    const carolSignUp = await signUp(emailC, 'Smoke Carol');
    check(carolSignUp.cookie.length === 0, 'third sign-up set no session cookie');
    await markEmailVerified(emailC);
    const carol = await signIn(emailC);
    check(carol.cookie.length > 0, 'invited account signs in after verification');
    const tokenC = await readToken(carol.cookie);
    const carolTeams = await listTeams(tokenC);
    check(carolTeams.some((team) => team.id === teamId), 'invited account is attached to the team');
    check(carolTeams.length === 1, 'invite creates exactly one membership');

    if (failures.length > 0) {
        throw new Error(`${failures.length} check(s) failed`);
    }

    console.log('\n' + JSON.stringify({ ok: true, run: RUN, teamId, accounts: 3 }));
}

void main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
