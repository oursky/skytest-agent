import { describe, expect, it } from 'vitest';

import {
    resolveBrowserBackendKind,
    validateBrowserBackendSupport,
} from '@/lib/runtime/browser-backend-capabilities';
import type { BrowserConfig, TargetConfig, TestStep } from '@/types';

function browserConfig(overrides: Partial<BrowserConfig> = {}): BrowserConfig {
    return {
        url: 'https://example.com',
        width: 1280,
        height: 800,
        ...overrides,
    };
}

function aiStep(action: string): TestStep {
    return { id: 'step-1', target: 'main', action, type: 'ai-action' };
}

function codeStep(action: string): TestStep {
    return { id: 'step-2', target: 'main', action, type: 'playwright-code' };
}

describe('resolveBrowserBackendKind', () => {
    it('defaults to the playwright backend', () => {
        expect(resolveBrowserBackendKind({ main: browserConfig() })).toBe('playwright');
    });

    it('uses the chrome bridge backend when a target selects it', () => {
        expect(
            resolveBrowserBackendKind({ main: browserConfig({ backend: 'chrome-bridge' }) })
        ).toBe('chrome-bridge');
    });

    it('ignores android targets', () => {
        const androidTarget: TargetConfig = {
            type: 'android',
            name: 'Pixel',
            deviceSelector: { mode: 'emulator-profile', emulatorProfileName: 'pixel' },
            appId: 'com.example.app',
            clearAppState: false,
            allowAllPermissions: false,
        };

        expect(resolveBrowserBackendKind({ main: browserConfig(), device: androidTarget })).toBe('playwright');
    });
});

describe('validateBrowserBackendSupport', () => {
    it('accepts AI steps on the chrome bridge backend', () => {
        const error = validateBrowserBackendSupport({
            targetConfigs: { main: browserConfig({ backend: 'chrome-bridge' }) },
            steps: [aiStep('Open the menu')],
            backendKind: 'chrome-bridge',
        });

        expect(error).toBeNull();
    });

    it('rejects playwright-code steps', () => {
        const error = validateBrowserBackendSupport({
            targetConfigs: { main: browserConfig({ backend: 'chrome-bridge' }) },
            steps: [codeStep('await page.getByText("Hello").click();')],
            backendKind: 'chrome-bridge',
        });

        expect(error).toContain('playwright-code');
    });

    it('rejects login flows because session state cannot be transferred', () => {
        const error = validateBrowserBackendSupport({
            targetConfigs: {
                main: browserConfig({ backend: 'chrome-bridge', loginFlowId: 'login-flow-id' }),
            },
            backendKind: 'chrome-bridge',
        });

        expect(error).toContain('login-flow-id');
    });

    it('rejects the virtual passkey authenticator', () => {
        const error = validateBrowserBackendSupport({
            targetConfigs: {
                main: browserConfig({ backend: 'chrome-bridge', webauthnVirtualAuthenticator: true }),
            },
            backendKind: 'chrome-bridge',
        });

        expect(error).toContain('passkey');
    });

    it('rejects more than one browser target', () => {
        const error = validateBrowserBackendSupport({
            targetConfigs: {
                main: browserConfig({ backend: 'chrome-bridge' }),
                second: browserConfig({ backend: 'chrome-bridge' }),
            },
            backendKind: 'chrome-bridge',
        });

        expect(error).toContain('one browser target per run');
    });

    it('enforces the host allowlist', () => {
        const error = validateBrowserBackendSupport({
            targetConfigs: { main: browserConfig({ backend: 'chrome-bridge' }) },
            backendKind: 'chrome-bridge',
            bridgeAllowedHosts: ['allowed.example.com'],
        });

        expect(error).toContain('allowlisted hosts');
    });

    it('allows hosts inside the allowlist', () => {
        const error = validateBrowserBackendSupport({
            targetConfigs: {
                main: browserConfig({ backend: 'chrome-bridge', url: 'https://app.allowed.example.com/login' }),
            },
            backendKind: 'chrome-bridge',
            bridgeAllowedHosts: ['allowed.example.com'],
        });

        expect(error).toBeNull();
    });

    it('never restricts the playwright backend', () => {
        const error = validateBrowserBackendSupport({
            targetConfigs: { main: browserConfig() },
            steps: [codeStep('await page.getByText("Hello").click();')],
            backendKind: 'playwright',
            bridgeAllowedHosts: ['allowed.example.com'],
        });

        expect(error).toBeNull();
    });
});
