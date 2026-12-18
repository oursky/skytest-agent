import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import type { Browser, BrowserContext, Page } from 'playwright';
import type { HarnessConfig } from './harness-types';

const HARNESS_DIR = path.dirname(fileURLToPath(import.meta.url));
const HARNESS_URL = 'http://harness.local';

function findWorkspaceRoot(): string {
    let dir = process.cwd();
    while (true) {
        if (
            existsSync(path.join(dir, 'src'))
            && existsSync(path.join(dir, 'tsconfig.json'))
        ) {
            return dir;
        }
        const parent = path.dirname(dir);
        if (parent === dir) {
            return process.cwd();
        }
        dir = parent;
    }
}

function findRepoRoot(): string {
    let dir = process.cwd();
    while (true) {
        if (existsSync(path.join(dir, '.greentest-dev'))) {
            return dir;
        }
        const parent = path.dirname(dir);
        if (parent === dir) {
            return process.cwd();
        }
        dir = parent;
    }
}

function configureBrowsersPath(): void {
    if (process.env.PLAYWRIGHT_BROWSERS_PATH) {
        return;
    }
    const candidate = path.join(findRepoRoot(), '.greentest-dev', 'ms-playwright');
    if (existsSync(candidate)) {
        process.env.PLAYWRIGHT_BROWSERS_PATH = candidate;
    }
}

export async function isBrowserHarnessAvailable(): Promise<boolean> {
    configureBrowsersPath();
    try {
        const { chromium } = await import('playwright');
        return existsSync(chromium.executablePath());
    } catch {
        return false;
    }
}

export async function buildHarnessBundle(): Promise<string> {
    const workspaceRoot = findWorkspaceRoot();
    const result = await build({
        entryPoints: [path.join(HARNESS_DIR, 'auth-flow-entry.tsx')],
        absWorkingDir: workspaceRoot,
        bundle: true,
        write: false,
        format: 'iife',
        platform: 'browser',
        target: ['chrome120'],
        jsx: 'automatic',
        tsconfig: path.join(workspaceRoot, 'tsconfig.json'),
        define: { 'process.env.NODE_ENV': '"test"' },
        loader: { '.css': 'empty' },
        alias: {
            '@/lib/auth/client': path.join(HARNESS_DIR, 'fake-auth-client.ts'),
            '@/app/auth-provider': path.join(HARNESS_DIR, 'fake-auth-provider.ts'),
            'next/navigation': path.join(HARNESS_DIR, 'fake-next-navigation.ts'),
        },
        logLevel: 'silent',
    });
    const output = result.outputFiles?.[0];
    if (!output) {
        throw new Error('The auth flow harness bundle was not produced');
    }
    return output.text;
}

export async function launchHarnessBrowser(): Promise<Browser> {
    configureBrowsersPath();
    const { chromium } = await import('playwright');
    return chromium.launch({ headless: true });
}

export async function openHarnessPage(
    browser: Browser,
    bundle: string,
    config: HarnessConfig,
    pathName = '/'
): Promise<{ context: BrowserContext; page: Page }> {
    const context = await browser.newContext({ locale: 'en-US' });
    const page = await context.newPage();
    await page.route(`${HARNESS_URL}/**`, async (route) => {
        const requestUrl = new URL(route.request().url());
        if (requestUrl.pathname === '/bundle.js') {
            await route.fulfill({ contentType: 'application/javascript', body: bundle });
            return;
        }
        await route.fulfill({
            contentType: 'text/html',
            body: '<!doctype html><html><head><meta charset="utf-8"></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>',
        });
    });
    await page.addInitScript((harnessConfig) => {
        window.__harnessConfig = harnessConfig;
    }, config);
    await page.goto(`${HARNESS_URL}${pathName}`);
    return { context, page };
}
