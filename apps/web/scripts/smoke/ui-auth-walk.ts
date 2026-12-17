/**
 * End-to-end walk of the authentication UI against a running app.
 *
 * The HTTP smoke (`smoke:auth`) proves the token pipeline. This proves the pages actually render and
 * that the browser flow completes: landing redirect, sign-up form, first-team creation, header
 * identity, account settings, sign-out, protected-page redirect, and sign-in again.
 *
 * Requires a running app and a Chromium build:
 *   npx playwright install chromium
 *   npm run dev
 *   npm run smoke:ui
 *
 * The page must be opened at an origin the auth provider trusts. It rejects state-changing requests
 * from any other origin, so browsing via an unlisted hostname fails with 403.
 */

import { chromium, type ConsoleMessage, type Page } from 'playwright';
import { config as loadEnv } from 'dotenv';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const BASE_URL = (process.env.SKYTEST_BASE_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
// Screenshots land beside the auth architecture doc. The repo ignores *.png, so they are
// working evidence for a review, not tracked artifacts; regenerate them with `npm run smoke:ui`.
const SHOTS = process.env.SKYTEST_UI_SHOT_DIR
    ?? fileURLToPath(new URL('../../../../docs/maintainers/ui-smoke-screenshots', import.meta.url));
const RUN = `${Date.now()}`;
const EMAIL = `ui-${RUN}@example.invalid`;
const PASSWORD = 'Ui-walk-password-1';
const ACCOUNT_NAME = 'UI Walker';
const TEAM_NAME = `UI Team ${RUN}`;

// Only the verification helper needs the app environment; the browser walk keeps its own target.
loadEnv({ path: new URL('../../../../.env.local', import.meta.url).pathname });

mkdirSync(SHOTS, { recursive: true });

const failures: string[] = [];
const consoleErrors: string[] = [];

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

async function main() {
    console.log(`ui smoke against ${BASE_URL} (run ${RUN})`);

    const browser = await chromium.launch();
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    attachConsoleCapture(page);

    try {
        console.log('\n[1] an unauthenticated visitor is sent to the sign-in page');
        await page.goto(BASE_URL, { waitUntil: 'networkidle' });
        await page.waitForURL(/\/sign-in$/, { timeout: 60_000 });
        record('1', `landing redirected to ${new URL(page.url()).pathname}`);
        await page.screenshot({ path: `${SHOTS}/01-signin.png`, fullPage: true });

        console.log('\n[2] the sign-up form opens');
        await page.getByRole('button', { name: /create an account/i }).click();
        await page.locator('input[type="text"]').first().waitFor({ state: 'visible' });
        record('2', 'toggled to sign-up mode');
        await page.screenshot({ path: `${SHOTS}/02-signup-form.png`, fullPage: true });

        console.log('\n[3] registering through the form shows the check-your-email state');
        await page.locator('input[type="text"]').first().fill(ACCOUNT_NAME);
        await page.locator('input[type="email"]').fill(EMAIL);
        await page.locator('input[type="password"]').fill(PASSWORD);
        await page.getByRole('button', { name: /^create account$/i }).click();
        await page.getByRole('heading', { name: /verify your email address/i }).waitFor({ state: 'visible', timeout: 60_000 });
        await page.waitForLoadState('networkidle');
        const verifyText = await page.locator('main').innerText();
        require_(verifyText.includes('Check your email to verify your address'), 'sign-up shows the check-your-email state');
        require_(verifyText.includes(EMAIL), 'the verification state names the account email');
        require_(new URL(page.url()).pathname === '/sign-in', 'sign-up stays on the sign-in page until verified');
        await page.screenshot({ path: `${SHOTS}/03-check-email.png`, fullPage: true });

        console.log('\n[3b] verifying the account and signing in through the form completes');
        await markEmailVerified(EMAIL);
        await page.getByRole('button', { name: /back to sign in/i }).click();
        await page.locator('input[type="email"]').fill(EMAIL);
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
        require_(headerText.includes(EMAIL), 'header shows the account email');
        require_(headerText.includes(TEAM_NAME), 'header shows the active team');
        await page.screenshot({ path: `${SHOTS}/05-header.png`, clip: { x: 0, y: 0, width: 1280, height: 120 } });

        console.log('\n[6] account settings renders the stored identity');
        await page.goto(`${BASE_URL}/settings/account`, { waitUntil: 'networkidle' });
        await page.waitForTimeout(800);
        const settingsText = await page.locator('main').innerText();
        require_(settingsText.includes(EMAIL), 'settings shows the account email');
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
        await page.locator('input[type="email"]').fill(EMAIL);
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

        console.log('\n' + JSON.stringify({ ok: true, run: RUN, email: EMAIL, team: TEAM_NAME, shots: SHOTS }));
    } catch (error) {
        await page.screenshot({ path: `${SHOTS}/FAILED.png`, fullPage: true }).catch(() => undefined);
        console.error('console errors:', consoleErrors);
        throw error;
    } finally {
        await browser.close();
    }
}

void main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
