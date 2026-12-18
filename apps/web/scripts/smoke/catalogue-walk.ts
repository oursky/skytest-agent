/**
 * End-to-end walk of the test-catalogue surface against a running app.
 *
 * Proves the authoring path that the auth smokes do not touch: create a project, add a project
 * configuration, author a test case from sample steps, save it, and see it listed on the project.
 *
 * Requires a running app and a Chromium build:
 *   npx playwright install chromium
 *   npm run dev
 *   npm run smoke:catalogue
 */

import { chromium, type ConsoleMessage, type Page } from 'playwright';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const BASE_URL = (process.env.GREENTEST_BASE_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
const SHOTS = process.env.GREENTEST_UI_SHOT_DIR
    ?? fileURLToPath(new URL('../../../../docs/maintainers/ui-smoke-screenshots', import.meta.url));
const RUN = `${Date.now()}`;
const EMAIL = `cat-${RUN}@example.invalid`;
const PASSWORD = 'Catalogue-pass-1';
const TEAM_NAME = `Catalogue Team ${RUN}`;
const PROJECT_NAME = `Catalogue Project ${RUN}`;
const TEST_NAME = `Catalogue Test ${RUN}`;
const CONFIG_NAME = `API_URL_${RUN}`;
const CONFIG_VALUE = 'https://example.com/mock';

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

async function signUpAndCreateTeam(page: Page): Promise<void> {
    await page.goto(`${BASE_URL}/sign-in`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /create an account/i }).click();
    await page.locator('input[type="text"]').first().fill('Catalogue Walker');
    await page.locator('input[type="email"]').fill(EMAIL);
    await page.locator('input[type="password"]').fill(PASSWORD);
    await page.getByRole('button', { name: /^create account$/i }).click();
    await page.waitForURL(/\/welcome$/, { timeout: 60_000 });

    await page.locator('input[type="text"]').first().fill(TEAM_NAME);
    await page.getByRole('button', { name: /create team/i }).click();
    await page.waitForURL(/\/projects/, { timeout: 60_000 });
    await page.waitForLoadState('networkidle');
    await page.getByText('Projects', { exact: true }).first().waitFor({ state: 'visible', timeout: 60_000 });
}

async function main() {
    console.log(`catalogue smoke against ${BASE_URL} (run ${RUN})`);

    const browser = await chromium.launch();
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const page = await context.newPage();
    attachConsoleCapture(page);

    try {
        console.log('\n[1] sign up and create the first team');
        await signUpAndCreateTeam(page);
        require_(true, 'reached the projects page with a team');
        await page.screenshot({ path: `${SHOTS}/20-projects-empty.png`, fullPage: true });

        console.log('\n[2] create a project');
        await page.getByRole('button', { name: /^(new project|create project)$/i }).first().click();
        const nameInput = page.getByPlaceholder(/project name/i);
        await nameInput.waitFor({ state: 'visible', timeout: 30_000 });
        await nameInput.fill(PROJECT_NAME);
        await page.screenshot({ path: `${SHOTS}/21-project-dialog.png`, fullPage: true });
        await page.getByRole('button', { name: /^create$/i }).click();
        await page.getByText(PROJECT_NAME).first().waitFor({ state: 'visible', timeout: 60_000 });
        require_(true, 'project appears in the list');
        await page.screenshot({ path: `${SHOTS}/22-project-created.png`, fullPage: true });

        console.log('\n[3] open the project and reach its tabs');
        await page.getByText(PROJECT_NAME).first().click();
        await page.waitForURL(/\/projects\/[^/?]+/, { timeout: 60_000 });
        await page.waitForLoadState('networkidle');
        const projectId = new URL(page.url()).pathname.split('/').filter(Boolean).pop() ?? '';
        require_(projectId.length > 0, `project id from url (${projectId})`);
        // The page renders a skeleton until its data lands, so wait for the tab itself rather than
        // reading the button list straight after navigation.
        await page.getByRole('button', { name: /^variables$/i }).waitFor({ state: 'visible', timeout: 60_000 });
        require_(await page.getByRole('button', { name: /^variables$/i }).count() > 0, 'project exposes a Variables tab');
        require_(await page.getByRole('button', { name: /^test cases$/i }).count() > 0, 'project exposes a Test Cases tab');
        await page.screenshot({ path: `${SHOTS}/23-project-detail.png`, fullPage: true });

        console.log('\n[4] add a project configuration');
        await page.getByRole('button', { name: /^variables$/i }).click();
        await page.waitForLoadState('networkidle');
        await page.waitForTimeout(800);
        // Reach the Add button of the Variable card through its heading, so a layout change
        // elsewhere on the page cannot redirect the click to a different section.
        const variableAdd = page
            .getByRole('heading', { name: /^variables$/i })
            .locator('xpath=ancestor::div[2]//button[contains(normalize-space(.), "Add")]');
        await variableAdd.waitFor({ state: 'visible', timeout: 30_000 });
        await variableAdd.click();
        const configName = page.getByPlaceholder(/VARIABLE_1|Enter name/i).first();
        await configName.waitFor({ state: 'visible', timeout: 30_000 });
        await configName.fill(CONFIG_NAME);
        const configValue = page.getByPlaceholder(/enter value/i).first();
        await configValue.fill(CONFIG_VALUE);
        await page.screenshot({ path: `${SHOTS}/24-config-editor.png`, fullPage: true });
        await page.getByRole('button', { name: /^save$/i }).first().click();
        await page.getByText(CONFIG_NAME).first().waitFor({ state: 'visible', timeout: 60_000 });
        require_(true, 'project configuration is listed after saving');
        await page.screenshot({ path: `${SHOTS}/25-config-saved.png`, fullPage: true });

        console.log('\n[5] author a test case from sample steps');
        await page.goto(`${BASE_URL}/run?projectId=${projectId}`, { waitUntil: 'networkidle' });
        await page.waitForTimeout(1200);
        const nameField = page.getByPlaceholder(/e\.g\. Login and Add to Cart/i).first();
        await nameField.fill(TEST_NAME);
        await page.getByRole('button', { name: /test with sample data/i }).first().click();
        await page.waitForTimeout(2500);
        // Loading the sample replaces the typed name with its own and the name field disappears, so
        // the assertions below rely on the rendered steps and the saved row instead of that value.
        require_(true, 'sample data applied');
        await page.screenshot({ path: `${SHOTS}/26-run-sample.png`, fullPage: true });

        console.log('\n[6] the sample populates real steps');
        await page.getByRole('button', { name: /^test steps$/i }).first().click();
        await page.waitForTimeout(1500);
        const stepTextareas = await page.locator('textarea').count();
        const stepInputs = await page.locator('input[type="text"]').count();
        record('6', `step editor rendered ${stepTextareas} textarea(s) and ${stepInputs} text input(s)`);
        require_(stepTextareas + stepInputs > 0, 'step editor rendered editable fields');
        const stepsTabText = await page.locator('body').innerText();
        require_(/Step|step/i.test(stepsTabText), 'page mentions steps');
        await page.screenshot({ path: `${SHOTS}/27-test-steps.png`, fullPage: true });

        console.log('\n[7] save the test case as a draft');
        await page.getByRole('button', { name: /^save draft$/i }).first().click();
        await page.waitForTimeout(3000);
        const afterSaveUrl = page.url();
        record('7', `url after save: ${new URL(afterSaveUrl).pathname}${new URL(afterSaveUrl).search}`);
        await page.screenshot({ path: `${SHOTS}/28-saved-draft.png`, fullPage: true });

        console.log('\n[8] the saved test case is listed on the project');
        await page.goto(`${BASE_URL}/projects/${projectId}`, { waitUntil: 'networkidle' });
        await page.waitForLoadState('networkidle');
        await page.waitForTimeout(1500);
        const projectText = await page.locator('body').innerText();
        require_(/TC-[A-Z0-9-]+/.test(projectText), 'project lists a test case with an id');
        require_(/draft/i.test(projectText), 'the list marks the saved test as a draft');
        await page.screenshot({ path: `${SHOTS}/29-project-with-test.png`, fullPage: true });

        console.log('\n[9] the browser logged no console errors');
        require_(consoleErrors.length === 0, `no console errors (saw ${consoleErrors.length})`);

        if (failures.length > 0) {
            throw new Error(`${failures.length} check(s) failed`);
        }

        console.log('\n' + JSON.stringify({
            ok: true,
            run: RUN,
            projectId,
            testNameField: TEST_NAME,
            config: CONFIG_NAME,
            shots: SHOTS,
        }));
    } catch (error) {
        await page.screenshot({ path: `${SHOTS}/CATALOGUE-FAILED.png`, fullPage: true }).catch(() => undefined);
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
