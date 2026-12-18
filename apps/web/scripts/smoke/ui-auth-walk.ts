/**
 * End-to-end walk of the authentication UI against a running app.
 *
 * The HTTP smoke (`smoke:auth`) proves the token pipeline. This proves the pages actually render
 * and that the browser flow completes: landing redirect, the sign-up affordance the deployment
 * offers, first-team creation, header identity, account settings, sign-out, protected-page
 * redirect, and sign-in again.
 *
 * The account the walk signs in with is provisioned in the database and removed at the end, so the
 * walk works when the deployment closes registration or limits sign-in to an allowlist. The
 * sign-up form only exists while registration is open, so the walk checks whether it is offered
 * instead of using it to create the account.
 *
 * Requires a running app and a Chromium build:
 *   npx playwright install chromium
 *   npm run dev
 *   npm run smoke:ui
 *
 * The page must be opened at an origin the auth provider trusts. It rejects state-changing requests
 * from any other origin, so browsing via an unlisted hostname fails with 403.
 */

import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium, type ConsoleMessage, type Page } from 'playwright';
import { config as loadEnv } from 'dotenv';

// The walk keeps its own target: `.env.local` names the public issuer, which is not necessarily
// where a browser on this machine should be driven. An explicit GREENTEST_BASE_URL still wins.
const BASE_URL = (process.env.GREENTEST_BASE_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
// Screenshots land beside the auth architecture doc. The repo ignores *.png, so they are
// working evidence for a review, not tracked artifacts; regenerate them with `npm run smoke:ui`.
const SHOTS = process.env.GREENTEST_UI_SHOT_DIR
    ?? fileURLToPath(new URL('../../../../docs/maintainers/ui-smoke-screenshots', import.meta.url));
const RUN = `${Date.now()}`;
const PASSWORD = randomBytes(24).toString('base64url');
const ACCOUNT_NAME = 'UI Walker';
const TEAM_NAME = `UI Team ${RUN}`;

// The database helpers reuse the app's Prisma client, which reads the same environment.
loadEnv({ path: new URL('../../../../.env.local', import.meta.url).pathname });

const SIGN_UP_ENABLED = !readSignUpDisabled();
const ALLOWED_LOGIN_EMAILS = readAllowedLoginEmails();

mkdirSync(SHOTS, { recursive: true });

const failures: string[] = [];
const consoleErrors: string[] = [];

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

function record(step: string, detail: string): void {
    console.log(`  [${step}] ${detail}`);
}

function require_(condition: boolean, message: string): void {
    if (!condition) {
        failures.push(message);
        console.error(`  FAIL ${message}`);
        return;
    }
    console.log(`  ok   ${message}`);
}

function attachConsoleCapture(page: Page): void {
    page.on('console', (message: ConsoleMessage) => {
        if (message.type() === 'error') {
            consoleErrors.push(message.text());
        }
    });
    page.on('pageerror', (error) => consoleErrors.push(`pageerror: ${error.message}`));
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

async function provisionAccount(email: string): Promise<void> {
    // Imported here so the Prisma client and the hasher read the environment `loadEnv` loaded.
    const prisma = await prismaClient();
    const { hashPassword } = await import('better-auth/crypto');
    const id = randomUUID();
    await prisma.user.create({ data: { id, name: ACCOUNT_NAME, email, emailVerified: true } });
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
}

async function pickFixtureEmail(): Promise<string> {
    if (ALLOWED_LOGIN_EMAILS.length === 0) {
        return `ui-${RUN}@example.invalid`;
    }

    // An allowlist admits only the addresses on it, so the walk can only sign in as one of those.
    // An address that already has an account is left alone: its password is unknown.
    for (const email of ALLOWED_LOGIN_EMAILS) {
        if (!(await userExists(email))) {
            return email;
        }
    }

    throw new Error(
        `GREENTEST_ALLOWED_LOGIN_EMAILS lists only addresses that already have accounts `
        + `(${ALLOWED_LOGIN_EMAILS.join(', ')}), so this walk cannot sign in as any of them. `
        + 'Add an allowlisted address without an account for the duration of the walk, or '
        + 'unset GREENTEST_ALLOWED_LOGIN_EMAILS.'
    );
}

async function cleanupFixtures(email: string): Promise<void> {
    const prisma = await prismaClient();
    try {
        // The team owns its memberships and projects, which cascade.
        await prisma.team.deleteMany({ where: { name: TEAM_NAME } });
        const user = await prisma.user.findUnique({ where: { email }, select: { id: true } });
        if (user) {
            await prisma.session.deleteMany({ where: { userId: user.id } });
            await prisma.account.deleteMany({ where: { userId: user.id } });
            await prisma.user.deleteMany({ where: { id: user.id } });
        }
    } finally {
        await prisma.$disconnect();
    }
}

async function main() {
    console.log(`ui smoke against ${BASE_URL} (run ${RUN})`);
    console.log(
        `deployment: registration ${SIGN_UP_ENABLED ? 'open' : 'closed'}, `
        + `allowlist ${ALLOWED_LOGIN_EMAILS.length === 0 ? 'unset' : ALLOWED_LOGIN_EMAILS.join(', ')}`
    );

    const browser = await chromium.launch();
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    attachConsoleCapture(page);
    let email: string | null = null;

    try {
        const fixtureEmail = await pickFixtureEmail();
        await provisionAccount(fixtureEmail);
        email = fixtureEmail;
        record('0', `provisioned ${fixtureEmail} for the walk`);

        console.log('\n[1] an unauthenticated visitor is sent to the sign-in page');
        await page.goto(BASE_URL, { waitUntil: 'networkidle' });
        await page.waitForURL(/\/sign-in$/, { timeout: 60_000 });
        record('1', `landing redirected to ${new URL(page.url()).pathname}`);
        await page.screenshot({ path: `${SHOTS}/01-signin.png`, fullPage: true });

        console.log('\n[2] the sign-up affordance matches the deployment policy');
        const createAccountButton = page.getByRole('button', { name: /create an account/i });
        if (SIGN_UP_ENABLED) {
            require_(await createAccountButton.count() === 1, 'registration is open, so the page offers sign-up');
            await createAccountButton.click();
            await page.locator('input[autocomplete="name"]').waitFor({ state: 'visible', timeout: 60_000 });
            record('2', 'toggled to sign-up mode');
            await page.screenshot({ path: `${SHOTS}/02-signup-form.png`, fullPage: true });
            await page.getByRole('button', { name: /already have an account/i }).click();
            await page.locator('input[autocomplete="name"]').waitFor({ state: 'detached', timeout: 60_000 });
        } else {
            require_(await createAccountButton.count() === 0, 'registration is closed, so the page hides sign-up');
            require_(
                await page.locator('input[autocomplete="name"]').count() === 0,
                'registration is closed, so the page offers no name field'
            );
            const buttons = await page.locator('main').getByRole('button').count();
            require_(
                buttons === 1,
                `registration is closed, so the form offers only its submit button (got ${buttons})`
            );
            await page.screenshot({ path: `${SHOTS}/02-signup-closed.png`, fullPage: true });
        }

        console.log('\n[3] signing in through the form completes');
        await page.locator('input[type="email"]').fill(fixtureEmail);
        await page.locator('input[type="password"]').fill(PASSWORD);
        await page.getByRole('button', { name: /^sign in$/i }).click();
        await page.waitForURL(/\/welcome$/, { timeout: 60_000 });
        await page.waitForLoadState('networkidle');
        require_(true, `sign-in landed on ${new URL(page.url()).pathname}`);
        await page.screenshot({ path: `${SHOTS}/03-welcome.png`, fullPage: true });

        console.log('\n[4] creating the first team completes');
        await page.locator('input[type="text"]').first().fill(TEAM_NAME);
        await page.getByRole('button', { name: /create team/i }).click();
        await page.waitForURL(/\/projects/, { timeout: 60_000 });
        await page.waitForLoadState('networkidle');
        await page.getByText('Projects', { exact: true }).first().waitFor({ state: 'visible', timeout: 60_000 });
        require_(true, `team created, landed on ${new URL(page.url()).pathname}`);
        await page.screenshot({ path: `${SHOTS}/04-projects.png`, fullPage: true });

        console.log('\n[5] the header reflects the signed-in account');
        const headerText = await page.locator('header').first().innerText();
        require_(headerText.includes(fixtureEmail), 'header shows the account email');
        require_(headerText.includes(TEAM_NAME), 'header shows the active team');
        await page.screenshot({ path: `${SHOTS}/05-header.png`, clip: { x: 0, y: 0, width: 1280, height: 120 } });

        console.log('\n[6] account settings renders the stored identity');
        await page.goto(`${BASE_URL}/settings/account`, { waitUntil: 'networkidle' });
        await page.waitForTimeout(800);
        const settingsText = await page.locator('main').innerText();
        require_(settingsText.includes(fixtureEmail), 'settings shows the account email');
        require_(settingsText.includes(ACCOUNT_NAME), 'settings shows the account name');
        await page.screenshot({ path: `${SHOTS}/06-account-settings.png`, fullPage: true });

        console.log('\n[7] signing out returns to the sign-in page');
        await page.getByRole('button', { name: /sign out/i }).click();
        await page.waitForURL(/\/sign-in$/, { timeout: 60_000 });
        await page.waitForLoadState('networkidle');
        require_(true, 'sign out landed on /sign-in');
        await page.screenshot({ path: `${SHOTS}/07-after-logout.png`, fullPage: true });

        console.log('\n[8] a protected page is not served after signing out');
        await page.goto(`${BASE_URL}/settings/account`, { waitUntil: 'networkidle' });
        await page.waitForTimeout(1_500);
        const afterLogout = new URL(page.url()).pathname;
        require_(afterLogout === '/' || afterLogout.startsWith('/sign-in'), `protected page resolved to ${afterLogout}`);

        console.log('\n[9] signing back in with the same credentials works');
        await page.goto(`${BASE_URL}/sign-in`, { waitUntil: 'networkidle' });
        await page.locator('input[type="email"]').fill(fixtureEmail);
        await page.locator('input[type="password"]').fill(PASSWORD);
        await page.getByRole('button', { name: /^sign in$/i }).click();
        await page.waitForURL(/\/projects|\/welcome/, { timeout: 60_000 });
        await page.waitForLoadState('networkidle');
        // Let the projects bootstrap settle before navigating away; leaving mid-request aborts it
        // and the app logs an abort as an error.
        await page.getByText('Projects', { exact: true }).first().waitFor({ state: 'visible', timeout: 60_000 });
        await page.waitForTimeout(600);
        require_(new URL(page.url()).pathname.startsWith('/projects'), 'sign-in landed on a signed-in page');
        await page.screenshot({ path: `${SHOTS}/09-signed-in-again.png`, fullPage: true });

        console.log('\n[10] the MCP page renders for a signed-in user');
        await page.goto(`${BASE_URL}/mcp`, { waitUntil: 'networkidle' });
        await page.waitForTimeout(800);
        require_(new URL(page.url()).pathname === '/mcp', 'mcp page stayed reachable');
        await page.screenshot({ path: `${SHOTS}/10-mcp.png`, fullPage: true });

        console.log('\n[11] the consent placeholder states that MCP is not enabled');
        await page.goto(`${BASE_URL}/consent`, { waitUntil: 'networkidle' });
        await page.waitForTimeout(500);
        const consentText = await page.locator('main').innerText();
        require_(/not enabled/i.test(consentText), 'consent page says the feature is not enabled');
        await page.screenshot({ path: `${SHOTS}/11-consent.png`, fullPage: true });

        console.log('\n[12] the browser logged no console errors');
        require_(consoleErrors.length === 0, `no console errors (saw ${consoleErrors.length})`);

        if (failures.length > 0) {
            throw new Error(`${failures.length} check(s) failed`);
        }

        console.log('\n' + JSON.stringify({ ok: true, run: RUN, email: fixtureEmail, team: TEAM_NAME, shots: SHOTS }));
    } catch (error) {
        await page.screenshot({ path: `${SHOTS}/FAILED.png`, fullPage: true }).catch(() => undefined);
        console.error('console errors:', consoleErrors);
        throw error;
    } finally {
        await browser.close();
        if (email !== null) {
            await cleanupFixtures(email);
        }
    }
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
