/**
 * End-to-end check of the authentication surface against a running app.
 *
 * Covers the two things unit tests cannot: that a real issued JWT authenticates the API, and that
 * two accounts stay isolated. Also exercises the two verification paths, which differ only by the
 * audience they accept.
 *
 * Accounts are provisioned directly in the database and then signed in over HTTP, so the run works
 * with registration open or closed. The sign-up endpoint is still exercised over HTTP against the
 * policy the deployment advertises in its environment:
 *   GREENTEST_DISABLE_SIGN_UP=true
 *   GREENTEST_ALLOWED_LOGIN_EMAILS=one@example.com
 * An allowlist also decides which fixture addresses the run may own. Each listed address without
 * an account is provisioned and removed by the run, so the multi-account checks only run when the
 * list has enough free addresses.
 *
 * Requires the app and its database to be running:
 *   npm run dev
 *   npm run smoke:auth
 */

import { randomBytes, randomUUID } from 'node:crypto';
import { config as loadEnv } from 'dotenv';

// The database helpers reuse the app's Prisma client, which reads the same environment.
loadEnv({ path: new URL('../../../../.env.local', import.meta.url).pathname });

const BASE_URL = (process.env.GREENTEST_BASE_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
const MCP_RESOURCE_URI = process.env.MCP_RESOURCE_URI ?? `${BASE_URL}/api/mcp`;
const RUN = `${Date.now()}`;
// Generated per run so an interrupted run never leaves an account whose password is in this file.
const PASSWORD = randomBytes(24).toString('base64url');
const SIGN_UP_DISABLED = readSignUpDisabled();
const ALLOWED_LOGIN_EMAILS = readAllowedLoginEmails();

const failures: string[] = [];
const skipped: string[] = [];
const createdEmails = new Set<string>();

const RATE_LIMIT_WINDOW_MS = 10_000;
const RATE_LIMIT_MAX_REQUESTS = 3;
const RATE_LIMIT_SAFETY_MS = 1_000;
const requestHistory = new Map<string, { count: number; lastAt: number }>();

interface FixtureAccount {
    email: string;
    name: string;
}

interface FixturePlan {
    signUpProbe: string;
    alice: string;
    bob: string | null;
    carol: string | null;
    blocked: string | null;
}

function readConfigValue(key: string): string {
    return process.env[key]?.trim() ?? '';
}

function readSignUpDisabled(): boolean {
    const value = readConfigValue('GREENTEST_DISABLE_SIGN_UP');
    if (value === '' || value === 'false') {
        return false;
    }
    if (value === 'true') {
        return true;
    }
    // The app refuses to start on any other value, so a running deployment never reaches this.
    throw new Error(`GREENTEST_DISABLE_SIGN_UP must be "true" or "false", received "${value}"`);
}

function readAllowedLoginEmails(): string[] {
    const configured = readConfigValue('GREENTEST_ALLOWED_LOGIN_EMAILS');
    if (configured.length === 0) {
        return [];
    }

    const emails = configured
        .split(',')
        .map((value) => value.trim().toLowerCase())
        .filter((value) => value.length > 0);
    if (emails.length === 0) {
        throw new Error('GREENTEST_ALLOWED_LOGIN_EMAILS must list at least one address or be empty');
    }
    return emails;
}

async function prismaClient() {
    const { prisma } = await import('@/lib/core/prisma');
    return prisma;
}

async function userExists(email: string): Promise<boolean> {
    const prisma = await prismaClient();
    const user = await prisma.user.findUnique({ where: { email }, select: { id: true } });
    return user !== null;
}

async function provisionAccount({ email, name }: FixtureAccount): Promise<void> {
    // Imported here so the Prisma client and the hasher read the environment `loadEnv` loaded.
    const prisma = await prismaClient();
    const { hashPassword } = await import('better-auth/crypto');
    const id = randomUUID();
    await prisma.user.create({ data: { id, name, email, emailVerified: true } });
    // The Account model has no relation to User, so deleting the user does not remove this row.
    await prisma.account.create({
        data: {
            accountId: id,
            providerId: 'credential',
            userId: id,
            password: await hashPassword(PASSWORD),
            // Account.updatedAt has no default and is required on create.
            updatedAt: new Date(),
        },
    });
    createdEmails.add(email);
}

async function removeAccount(email: string): Promise<void> {
    const prisma = await prismaClient();
    const user = await prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (!user) {
        return;
    }
    await prisma.session.deleteMany({ where: { userId: user.id } });
    await prisma.account.deleteMany({ where: { userId: user.id } });
    await prisma.user.deleteMany({ where: { id: user.id } });
}

async function cleanupFixtures(teamId: string | null): Promise<void> {
    const prisma = await prismaClient();
    try {
        if (teamId !== null && teamId.length > 0) {
            // The team owns its memberships, projects and pending invites, which cascade.
            await prisma.team.deleteMany({ where: { id: teamId } });
        }
        for (const email of createdEmails) {
            const user = await prisma.user.findUnique({ where: { email }, select: { id: true } });
            if (!user) {
                continue;
            }
            await prisma.session.deleteMany({ where: { userId: user.id } });
            await prisma.account.deleteMany({ where: { userId: user.id } });
            await prisma.user.deleteMany({ where: { id: user.id } });
        }
        createdEmails.clear();
    } finally {
        await prisma.$disconnect();
    }
}

async function planFixtures(): Promise<FixturePlan> {
    if (ALLOWED_LOGIN_EMAILS.length === 0) {
        return {
            signUpProbe: `smoke-signup-${RUN}@example.invalid`,
            alice: `smoke-a-${RUN}@example.invalid`,
            bob: `smoke-b-${RUN}@example.invalid`,
            carol: `smoke-c-${RUN}@example.invalid`,
            blocked: null,
        };
    }

    // An allowlist admits only the addresses on it, so those are the only fixtures this run can
    // sign in as. An address that already has an account is left alone: its password is unknown.
    const free: string[] = [];
    for (const email of ALLOWED_LOGIN_EMAILS) {
        if (!(await userExists(email))) {
            free.push(email);
        }
    }
    if (free.length === 0) {
        throw new Error(
            `GREENTEST_ALLOWED_LOGIN_EMAILS lists only addresses that already have accounts `
            + `(${ALLOWED_LOGIN_EMAILS.join(', ')}), so this run cannot sign in as any of them. `
            + 'Add an allowlisted address without an account for the duration of the run, or '
            + 'unset GREENTEST_ALLOWED_LOGIN_EMAILS.'
        );
    }

    return {
        signUpProbe: free[0],
        alice: free[0],
        bob: free[1] ?? null,
        carol: free[2] ?? null,
        blocked: `smoke-blocked-${RUN}@example.invalid`,
    };
}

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

function skip(message: string): void {
    skipped.push(message);
    console.log(`  skip ${message}`);
}

function skipAllowlistShortfall(checkName: string): void {
    skip(`${checkName}: GREENTEST_ALLOWED_LOGIN_EMAILS has fewer addresses without an account than the check needs`);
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

async function checkSignUpPolicy(plan: FixturePlan): Promise<void> {
    const probe = await postAuth('/sign-up/email', {
        email: plan.signUpProbe,
        password: PASSWORD,
        name: 'Smoke Signup',
    });
    const probeBody = await readJson(probe) as { code?: unknown };

    if (SIGN_UP_DISABLED) {
        check(
            probe.status === 400 && probeBody.code === 'EMAIL_PASSWORD_SIGN_UP_DISABLED',
            `sign-up is refused with 400 EMAIL_PASSWORD_SIGN_UP_DISABLED (got ${probe.status} ${String(probeBody.code)})`
        );
        check(collectCookies(probe).length === 0, 'refused sign-up set no session cookie');
        check(!(await userExists(plan.signUpProbe)), 'refused sign-up created no account');
    } else {
        check(probe.status === 200, `sign-up succeeds while registration is open (got ${probe.status})`);
        check(collectCookies(probe).length === 0, 'sign-up set no session cookie');
        if (probe.ok) {
            // The account the allowed sign-up created is unverified and would hold this fixture
            // address, so remove it before the run provisions it as a signed-in fixture.
            createdEmails.add(plan.signUpProbe);
            await removeAccount(plan.signUpProbe);
            createdEmails.delete(plan.signUpProbe);
        }
    }

    if (plan.blocked === null) {
        return;
    }

    const refused = await postAuth('/sign-up/email', {
        email: plan.blocked,
        password: PASSWORD,
        name: 'Smoke Blocked',
    });
    const refusedBody = await readJson(refused) as { code?: unknown };
    check(
        refused.status === 403 && refusedBody.code === 'ACCOUNT_NOT_ALLOWED',
        `sign-up for an address outside the allowlist is refused with 403 ACCOUNT_NOT_ALLOWED (got ${refused.status} ${String(refusedBody.code)})`
    );
    check(collectCookies(refused).length === 0, 'refused sign-up set no session cookie');
    check(!(await userExists(plan.blocked)), 'refused sign-up created no account');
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
    console.log(
        `deployment: registration ${SIGN_UP_DISABLED ? 'closed' : 'open'}, `
        + `allowlist ${ALLOWED_LOGIN_EMAILS.length === 0 ? 'unset' : ALLOWED_LOGIN_EMAILS.join(', ')}`
    );

    const plan = await planFixtures();
    let teamId: string | null = null;

    try {
        console.log('\n[1] unauthenticated access is rejected');
        const anonymous = await fetch(`${BASE_URL}/api/health/live`);
        check(anonymous.ok, 'health endpoint reachable');
        const noToken = await fetch(`${BASE_URL}/api/teams`);
        check(noToken.status === 401, `GET /api/teams without a token returns 401 (got ${noToken.status})`);

        console.log('\n[2] registration follows the deployment policy');
        await checkSignUpPolicy(plan);

        console.log('\n[3] provisioned accounts sign in over HTTP');
        await provisionAccount({ email: plan.alice, name: 'Smoke Alice' });
        const alice = await signIn(plan.alice);
        check(alice.cookie.length > 0, 'first account signs in');

        let bob: { cookie: string } | null = null;
        if (plan.bob === null) {
            skipAllowlistShortfall('second account signs in');
        } else {
            await provisionAccount({ email: plan.bob, name: 'Smoke Bob' });
            bob = await signIn(plan.bob);
            check(bob.cookie.length > 0, 'second account signs in');
        }

        if (plan.carol !== null) {
            await provisionAccount({ email: plan.carol, name: 'Smoke Carol' });
        }

        if (plan.blocked !== null) {
            await provisionAccount({ email: plan.blocked, name: 'Smoke Blocked' });
            const refused = await postAuth('/sign-in/email', { email: plan.blocked, password: PASSWORD });
            const refusedBody = await readJson(refused) as { code?: unknown };
            check(
                refused.status === 403 && refusedBody.code === 'ACCOUNT_NOT_ALLOWED',
                `sign-in for an address outside the allowlist is refused with 403 ACCOUNT_NOT_ALLOWED (got ${refused.status} ${String(refusedBody.code)})`
            );
            check(collectCookies(refused).length === 0, 'refused sign-in set no session cookie');
        }

        console.log('\n[4] issued tokens carry the expected claims');
        const tokenA = await readToken(alice.cookie);
        const tokenB = bob === null ? null : await readToken(bob.cookie);
        const [headerB64, payloadB64] = tokenA.split('.');
        const header = decodeJwtPart(headerB64);
        const payload = decodeJwtPart(payloadB64);
        check(header.alg === 'EdDSA', `token is signed with EdDSA (got ${String(header.alg)})`);
        check(payload.iss === BASE_URL, `issuer is ${BASE_URL}`);
        check(payload.aud === BASE_URL, `audience is ${BASE_URL}`);
        check(typeof payload.sub === 'string' && payload.sub.length > 0, 'subject is present');
        check(typeof payload.exp === 'number', 'expiry is present');

        console.log('\n[5] each account is authenticated independently');
        check((await listTeams(tokenA)).length === 0, 'first account starts with no teams');
        if (tokenB === null) {
            skipAllowlistShortfall('second account starts with no teams');
        } else {
            check((await listTeams(tokenB)).length === 0, 'second account starts with no teams');
        }

        const created = await fetch(`${BASE_URL}/api/teams`, {
            method: 'POST',
            headers: authed(tokenA),
            body: JSON.stringify({ name: `Smoke Team ${RUN}` }),
        });
        check(created.status === 201, `POST /api/teams returns 201 (got ${created.status})`);
        const createdTeam = await readJson(created) as { id?: unknown };
        teamId = typeof createdTeam.id === 'string' ? createdTeam.id : '';
        check(teamId.length > 0, 'team id is returned');

        check((await listTeams(tokenA)).length === 1, 'creator sees the new team');
        if (tokenB === null) {
            skipAllowlistShortfall('other account cannot see it');
        } else {
            check((await listTeams(tokenB)).length === 0, 'other account cannot see it');
        }

        console.log('\n[6] the two verification paths reject each other');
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

        console.log('\n[7] OAuth discovery is published at the issuer root');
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

        console.log('\n[8] an invited email is linked on first authenticated request');
        const invitee = plan.carol ?? `smoke-invite-${RUN}@example.invalid`;
        const invite = await fetch(`${BASE_URL}/api/teams/${teamId}/members`, {
            method: 'POST',
            headers: authed(tokenA),
            body: JSON.stringify({ email: invitee }),
        });
        check(invite.status === 201 || invite.status === 200, `invite returns success (got ${invite.status})`);

        if (plan.carol === null) {
            skipAllowlistShortfall('invited account is attached to the team');
        } else {
            const carol = await signIn(plan.carol);
            check(carol.cookie.length > 0, 'invited account signs in');
            const tokenC = await readToken(carol.cookie);
            const carolTeams = await listTeams(tokenC);
            check(carolTeams.some((team) => team.id === teamId), 'invited account is attached to the team');
            check(carolTeams.length === 1, 'invite creates exactly one membership');
        }
    } finally {
        await cleanupFixtures(teamId);
    }

    if (failures.length > 0) {
        throw new Error(`${failures.length} check(s) failed`);
    }

    console.log('\n' + JSON.stringify({
        ok: true,
        run: RUN,
        teamId,
        accounts: [plan.alice, plan.bob, plan.carol].filter((email) => email !== null).length,
        skipped,
    }));
}

void main().catch(async (error) => {
    console.error(error);
    process.exitCode = 1;
    try {
        const prisma = await prismaClient();
        await prisma.$disconnect();
    } catch {
        // The failure is already on its way to the exit code; a cleanup error must not hide it.
    }
});
