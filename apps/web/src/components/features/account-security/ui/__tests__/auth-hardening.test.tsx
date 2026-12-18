import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, BrowserContext, Page } from 'playwright';
import {
    buildHarnessBundle,
    isBrowserHarnessAvailable,
    launchHarnessBrowser,
    openHarnessPage,
} from './harness/browser-harness';
import type { HarnessCall, HarnessConfig } from './harness/harness-types';

const TOTP_URI = 'otpauth://totp/GreenTest:ada%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=GreenTest&period=30&digits=6';
const TOTP_SECRET = 'JBSWY3DPEHPK3PXP';
const PASSWORD = 'a-long-enough-password';

const browserAvailable = await isBrowserHarnessAvailable();

let browser!: Browser;
let bundle = '';
const openContexts: BrowserContext[] = [];

async function openHarness(config: HarnessConfig, pathName = '/'): Promise<Page> {
    const { context, page } = await openHarnessPage(browser, bundle, config, pathName);
    openContexts.push(context);
    return page;
}

async function waitForText(page: Page, text: string, exact = false): Promise<void> {
    await page.getByText(text, { exact }).first().waitFor({ state: 'visible', timeout: 10_000 });
}

async function readCalls(page: Page): Promise<HarnessCall[]> {
    return page.evaluate(() => window.__harnessState?.calls ?? []);
}

async function readNavigations(page: Page): Promise<string[]> {
    return page.evaluate(() => window.__harnessState?.navigations ?? []);
}

describe.skipIf(!browserAvailable)('auth hardening client flows', () => {
    beforeAll(async () => {
        bundle = await buildHarnessBundle();
        browser = await launchHarnessBrowser();
    }, 60_000);

    afterEach(async () => {
        await Promise.all(openContexts.splice(0).map((context) => context.close()));
    });

    afterAll(async () => {
        await browser.close();
    });

    it('enables an authenticator app, verifies a code and shows backup codes only once', async () => {
        const page = await openHarness({
            target: 'two-factor',
            session: {
                user: {
                    id: 'user-1',
                    name: 'Ada',
                    email: 'ada@example.com',
                    twoFactorEnabled: false,
                },
            },
            responses: {
                'twoFactor.enable': [{
                    data: {
                        method: 'totp',
                        totpURI: TOTP_URI,
                        backupCodes: ['ABCD-1234', 'EFGH-5678'],
                    },
                }],
                'twoFactor.verifyTotp': [
                    { error: { code: 'INVALID_CODE', message: 'Invalid code' } },
                    { data: { token: 'session-token', user: { id: 'user-1', twoFactorEnabled: true } } },
                ],
            },
        });

        await waitForText(page, 'Two-factor authentication is off. Add an authenticator app to require a code when you sign in.');
        await page.getByRole('button', { name: 'Enable authenticator app' }).click();
        await waitForText(page, 'Enter your account password to start setting up an authenticator app.');

        await page.locator('input[type="password"]').fill(PASSWORD);
        await page.getByRole('button', { name: 'Continue' }).click();
        await waitForText(page, TOTP_SECRET, true);
        await waitForText(page, TOTP_URI, true);

        expect(await page.getByText('ABCD-1234').count()).toBe(0);
        expect(await readCalls(page)).toContainEqual({
            method: 'twoFactor.enable',
            body: { password: PASSWORD, method: 'totp' },
        });

        await page.locator('input[autocomplete="one-time-code"]').fill('123456');
        await page.getByRole('button', { name: 'Verify and enable' }).click();
        await waitForText(page, 'That code is invalid or expired. Enter the current code from your authenticator app.');
        expect(await page.getByText('ABCD-1234').count()).toBe(0);

        await page.locator('input[autocomplete="one-time-code"]').fill('654321');
        await page.getByRole('button', { name: 'Verify and enable' }).click();
        await waitForText(page, 'Two-factor authentication is on. Signing in now requires a code from your authenticator app.');
        await waitForText(page, 'ABCD-1234');
        await waitForText(page, 'EFGH-5678');
        await waitForText(page, 'Save these backup codes somewhere safe. Each code works once. They are shown only once.');

        const calls = await readCalls(page);
        expect(calls.filter((call) => call.method === 'twoFactor.verifyTotp').map((call) => call.body)).toEqual([
            { code: '123456', trustDevice: false },
            { code: '654321', trustDevice: false },
        ]);

        await page.getByRole('button', { name: 'Done' }).click();
        await page.getByText('ABCD-1234', { exact: false }).waitFor({ state: 'detached', timeout: 10_000 });
        await waitForText(page, 'Turn off two-factor authentication');
    });

    it('reports a wrong account password when starting two-factor setup', async () => {
        const page = await openHarness({
            target: 'two-factor',
            session: {
                user: {
                    id: 'user-1',
                    name: 'Ada',
                    email: 'ada@example.com',
                    twoFactorEnabled: false,
                },
            },
            responses: {
                'twoFactor.enable': [{ error: { code: 'INVALID_PASSWORD', message: 'Invalid password' } }],
            },
        });

        await waitForText(page, 'Two-factor authentication is off. Add an authenticator app to require a code when you sign in.');
        await page.getByRole('button', { name: 'Enable authenticator app' }).click();
        await page.locator('input[type="password"]').fill('not-the-password');
        await page.getByRole('button', { name: 'Continue' }).click();

        await waitForText(page, 'That password is not correct.');
        expect(await page.getByText('Setup key').count()).toBe(0);
        expect(await readCalls(page)).toContainEqual({
            method: 'twoFactor.enable',
            body: { password: 'not-the-password', method: 'totp' },
        });
    });

    it('turns two-factor off after the account password is confirmed', async () => {
        const page = await openHarness({
            target: 'two-factor',
            session: {
                user: {
                    id: 'user-1',
                    name: 'Ada',
                    email: 'ada@example.com',
                    twoFactorEnabled: true,
                },
            },
            responses: {
                'twoFactor.disable': [
                    { error: { code: 'INVALID_PASSWORD', message: 'Invalid password' } },
                    { data: { status: true } },
                ],
            },
        });

        await waitForText(page, 'Two-factor authentication is on. Signing in now requires a code from your authenticator app.');
        await page.getByRole('button', { name: 'Turn off two-factor authentication' }).click();
        await waitForText(page, 'Enter your account password to turn off two-factor authentication.');

        await page.locator('input[type="password"]').fill('not-the-password');
        await page.getByRole('button', { name: 'Turn off' }).click();
        await waitForText(page, 'That password is not correct.');

        await page.locator('input[type="password"]').fill(PASSWORD);
        await page.getByRole('button', { name: 'Turn off' }).click();
        await waitForText(page, 'Two-factor authentication is off. Add an authenticator app to require a code when you sign in.');

        expect((await readCalls(page)).filter((call) => call.method === 'twoFactor.disable').map((call) => call.body)).toEqual([
            { password: 'not-the-password' },
            { password: PASSWORD },
        ]);
    });

    it('asks for email verification after sign-up and can resend the message', async () => {
        const page = await openHarness({
            target: 'sign-in',
            signUpEnabled: true,
            responses: {
                'signUp.email': [{
                    data: {
                        token: null,
                        user: { id: 'user-2', name: 'New User', email: 'new@example.com' },
                    },
                }],
                sendVerificationEmail: [{ data: { status: true } }],
            },
        });

        await page.getByRole('button', { name: 'Create an account', exact: true }).click();
        await page.locator('input[autocomplete="name"]').fill('New User');
        await page.locator('input[type="email"]').fill('new@example.com');
        await page.locator('input[type="password"]').fill(PASSWORD);
        await page.getByRole('button', { name: 'Create account', exact: true }).click();

        await waitForText(page, 'Verify your email address');
        await waitForText(page, 'Check your email to verify your address. We sent a verification link to new@example.com.');
        expect(await readNavigations(page)).toEqual([]);

        await page.getByRole('button', { name: 'Send verification email again' }).click();
        await waitForText(page, 'Verification email sent. Check your inbox.');

        expect(await readCalls(page)).toEqual([
            {
                method: 'signUp.email',
                body: { email: 'new@example.com', password: PASSWORD, name: 'New User' },
            },
            {
                method: 'sendVerificationEmail',
                body: { email: 'new@example.com', callbackURL: '/sign-in' },
            },
        ]);
    });

    it('says an unverified address cannot sign in yet and offers a resend', async () => {
        const page = await openHarness({
            target: 'sign-in',
            responses: {
                'signIn.email': [{ error: { code: 'EMAIL_NOT_VERIFIED', message: 'Email not verified' } }],
                sendVerificationEmail: [{ data: { status: true } }],
            },
        });

        await page.locator('input[type="email"]').fill('ada@example.com');
        await page.locator('input[type="password"]').fill(PASSWORD);
        await page.getByRole('button', { name: 'Sign in', exact: true }).click();

        await waitForText(page, 'This email address is not verified yet. Open the verification link we sent to ada@example.com, or send a new one.');
        await page.getByRole('button', { name: 'Send verification email again' }).click();
        await waitForText(page, 'Verification email sent. Check your inbox.');

        expect(await readCalls(page)).toEqual([
            {
                method: 'signIn.email',
                body: { email: 'ada@example.com', password: PASSWORD },
            },
            {
                method: 'sendVerificationEmail',
                body: { email: 'ada@example.com', callbackURL: '/sign-in' },
            },
        ]);
    });

    it('asks for the second factor instead of finishing a redirected sign-in', async () => {
        const page = await openHarness({
            target: 'sign-in',
            autoLoginOnRefresh: true,
            responses: {
                'signIn.email': [{ data: { twoFactorRedirect: true, twoFactorMethods: ['totp'] } }],
                'twoFactor.verifyTotp': [
                    { error: { code: 'INVALID_CODE', message: 'Invalid code' } },
                    { data: { token: 'session-token', user: { id: 'user-1', twoFactorEnabled: true } } },
                ],
            },
        });
        await page.evaluate(() => {
            window.sessionStorage.setItem('greentest.postLoginRedirect', '/projects');
        });

        await page.locator('input[type="email"]').fill('ada@example.com');
        await page.locator('input[type="password"]').fill(PASSWORD);
        await page.getByRole('button', { name: 'Sign in', exact: true }).click();

        await waitForText(page, 'Enter the 6-digit code from your authenticator app.');
        expect(await readNavigations(page)).toEqual([]);

        await page.locator('input[autocomplete="one-time-code"]').fill('111111');
        await page.getByRole('button', { name: 'Verify', exact: true }).click();
        await waitForText(page, 'That code is invalid or expired. Enter the current code from your authenticator app.');
        expect(await readNavigations(page)).toEqual([]);

        await page.locator('input[autocomplete="one-time-code"]').fill('222222');
        await page.getByRole('button', { name: 'Verify', exact: true }).click();
        await page.waitForFunction(() => (window.__harnessState?.navigations ?? []).includes('replace:/projects'));
        await page.waitForTimeout(150);
        expect(await readNavigations(page)).toEqual(['replace:/projects']);

        expect((await readCalls(page)).filter((call) => call.method === 'twoFactor.verifyTotp').map((call) => call.body)).toEqual([
            { code: '111111', trustDevice: false },
            { code: '222222', trustDevice: false },
        ]);
    });

    it('keeps reporting the configured base URL when the sign-in origin is rejected', async () => {
        const page = await openHarness({
            target: 'sign-in',
            identityBaseUrl: 'https://greentest.example',
            responses: {
                'signIn.email': [{ error: { code: 'INVALID_ORIGIN', message: 'Invalid origin' } }],
            },
        });

        await page.locator('input[type="email"]').fill('ada@example.com');
        await page.locator('input[type="password"]').fill(PASSWORD);
        await page.getByRole('button', { name: 'Sign in', exact: true }).click();

        await waitForText(page, 'This address is not allowed to sign in. Open the app at https://greentest.example.');
    });

    it('offers no sign-up when registration is closed', async () => {
        const page = await openHarness({
            target: 'sign-in',
            signUpEnabled: false,
        });

        await waitForText(page, 'Sign in with your email and password.');
        expect(await page.getByRole('heading', { name: 'Sign in' }).count()).toBe(1);
        expect(await page.getByRole('button', { name: 'Create an account', exact: true }).count()).toBe(0);
        expect(await page.getByRole('button').count()).toBe(1);
        expect(await page.locator('input[autocomplete="name"]').count()).toBe(0);
    });

    it('says an account is not allowed on this deployment', async () => {
        const page = await openHarness({
            target: 'sign-in',
            responses: {
                'signIn.email': [{ error: { code: 'ACCOUNT_NOT_ALLOWED', message: 'Account not allowed' } }],
            },
        });

        await page.locator('input[type="email"]').fill('ada@example.com');
        await page.locator('input[type="password"]').fill(PASSWORD);
        await page.getByRole('button', { name: 'Sign in', exact: true }).click();

        await waitForText(page, 'This account is not permitted to sign in on this deployment. Ask an administrator to allow your email address.');
        expect(await page.getByText('Sign in failed. Check your email and password.').count()).toBe(0);
        expect(await readCalls(page)).toEqual([
            { method: 'signIn.email', body: { email: 'ada@example.com', password: PASSWORD } },
        ]);
    });

    it('returns to sign-in when the server refuses a sign-up because registration is closed', async () => {
        const page = await openHarness({
            target: 'sign-in',
            signUpEnabled: true,
            responses: {
                'signUp.email': [{ error: { code: 'EMAIL_PASSWORD_SIGN_UP_DISABLED', message: 'Sign up disabled' } }],
            },
        });

        await page.getByRole('button', { name: 'Create an account', exact: true }).click();
        await page.locator('input[autocomplete="name"]').fill('New User');
        await page.locator('input[type="email"]').fill('new@example.com');
        await page.locator('input[type="password"]').fill(PASSWORD);
        await page.getByRole('button', { name: 'Create account', exact: true }).click();

        await waitForText(page, 'Registration is closed on this deployment. Sign in with an existing account.');
        expect(await page.getByRole('heading', { name: 'Sign in' }).count()).toBe(1);
        expect(await page.locator('input[autocomplete="name"]').count()).toBe(0);
    });

    it('requires the new password minimum on sign-up but still lets an older password sign in', async () => {
        const page = await openHarness({
            target: 'sign-in',
            signUpEnabled: true,
            responses: {
                'signIn.email': [{ error: { code: 'INVALID_CREDENTIALS', message: 'Invalid credentials' } }],
            },
        });

        await page.getByRole('button', { name: 'Create an account', exact: true }).click();
        await page.locator('input[type="email"]').fill('new@example.com');
        await page.locator('input[type="password"]').fill('ten-chars1');
        await page.getByRole('button', { name: 'Create account', exact: true }).click();
        await waitForText(page, 'Password must be at least 12 characters.');
        expect(await readCalls(page)).toEqual([]);

        await page.getByRole('button', { name: 'Already have an account? Sign in' }).click();
        await page.locator('input[type="email"]').fill('ada@example.com');
        await page.locator('input[type="password"]').fill('ten-chars1');
        await page.getByRole('button', { name: 'Sign in', exact: true }).click();
        await waitForText(page, 'Sign in failed. Check your email and password.');
        expect(await readCalls(page)).toContainEqual({
            method: 'signIn.email',
            body: { email: 'ada@example.com', password: 'ten-chars1' },
        });
    });

    it('verifies an email token from the link and continues to sign in', async () => {
        const page = await openHarness(
            {
                target: 'verify-email',
                responses: {
                    verifyEmail: [{ data: { status: true, user: null } }],
                },
            },
            '/verify-email?token=abc123'
        );

        await waitForText(page, 'Email verified');
        await waitForText(page, 'Your email address is verified. You can sign in now.');
        expect(await readCalls(page)).toEqual([
            { method: 'verifyEmail', body: { query: { token: 'abc123' } } },
        ]);

        await page.getByRole('button', { name: 'Go to sign in' }).click();
        await page.waitForFunction(() => (window.__harnessState?.navigations ?? []).includes('push:/sign-in'));
    });

    it('handles a verification link with no token', async () => {
        const page = await openHarness({ target: 'verify-email' }, '/verify-email');

        await waitForText(page, 'This link is missing its verification token. Open the latest link from your verification email.');
        expect(await readCalls(page)).toEqual([]);
    });

    it('handles an invalid or already-used verification token', async () => {
        const page = await openHarness(
            {
                target: 'verify-email',
                responses: {
                    verifyEmail: [{ error: { code: 'INVALID_TOKEN', message: 'Invalid token' } }],
                },
            },
            '/verify-email?token=used'
        );

        await waitForText(page, 'This verification link is invalid. Sign in and request a new one.');
    });

    it('handles an expired verification token', async () => {
        const page = await openHarness(
            {
                target: 'verify-email',
                responses: {
                    verifyEmail: [{ error: { code: 'TOKEN_EXPIRED', message: 'Token expired' } }],
                },
            },
            '/verify-email?token=expired'
        );

        await waitForText(page, 'This verification link has expired. Sign in and request a new one.');
    });

    it('renders the two-factor section under the account card', async () => {
        const page = await openHarness({
            target: 'account-settings',
            isLoggedIn: true,
            user: { id: 'user-1', name: 'Ada', email: 'ada@example.com' },
            session: {
                user: {
                    id: 'user-1',
                    name: 'Ada',
                    email: 'ada@example.com',
                    twoFactorEnabled: false,
                },
            },
        });

        await waitForText(page, 'Account settings');
        await waitForText(page, 'Two-factor authentication');
        await waitForText(page, 'Two-factor authentication is off. Add an authenticator app to require a code when you sign in.');
    });
});
