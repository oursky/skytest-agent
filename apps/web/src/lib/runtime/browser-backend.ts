import type { BrowserContext, Page } from 'playwright';
import type { BrowserNetworkGuard } from '@/lib/runtime/browser-network-guard';
import type { BrowserBackendKind, BrowserConfig, BrowserStorageState, TestEvent } from '@/types';

/**
 * Browser backends drive a real browser for AI steps. The Playwright backend owns a
 * headless Chromium it launches itself; the Chrome Bridge backend drives a desktop
 * Chrome that a human controls through the Midscene extension.
 */
export type { BrowserBackendKind };

export interface BrowserBackendCapabilities {
    /** Playwright `Page` API is available, so `playwright-code` steps can execute. */
    supportsPlaywrightCode: boolean;
    /** Per-request interception is available, so the SSRF network guard can run. */
    supportsRequestInterception: boolean;
    /** Login state can be captured from one context and replayed into another. */
    supportsStorageStateTransfer: boolean;
    /** Browser console output can be streamed into run logs. */
    supportsConsoleCapture: boolean;
    /** More than one browser target can be driven inside a single run. */
    supportsMultipleTargets: boolean;
    /** Viewport dimensions from the test case configuration are honoured. */
    supportsViewportConfig: boolean;
    /** A virtual WebAuthn authenticator can be installed for passkey ceremonies. */
    supportsVirtualAuthenticator: boolean;
}

export interface BrowserAgentLike {
    aiAct(instruction: string): Promise<unknown>;
    aiAssert(assertion: string): Promise<unknown>;
    aiQuery(query: string): Promise<unknown>;
    setAIActContext(context: string): void | Promise<void>;
}

export interface BrowserScreenshot {
    mimeType: string;
    base64: string;
}

export interface BrowserTargetHandle {
    targetId: string;
    agent: BrowserAgentLike;
    /** Only Playwright-family backends expose a real Playwright page. */
    page?: Page;
    /** Only Playwright-family backends expose a real Playwright context. */
    context?: BrowserContext;
    networkGuard?: BrowserNetworkGuard;
    navigate(url: string): Promise<void>;
    screenshot(): Promise<BrowserScreenshot | null>;
    close(): Promise<void>;
}

export interface BrowserBackendLogger {
    (message: string, level?: 'info' | 'error' | 'success', browserId?: string): void;
}

export interface BrowserActionCounter {
    count: number;
}

export interface OpenBrowserTargetParams {
    targetId: string;
    browserConfig: BrowserConfig;
    midsceneModelConfig: Record<string, string | number>;
    onEvent: (event: TestEvent) => void;
    log: BrowserBackendLogger;
    signal?: AbortSignal;
    actionCounter?: BrowserActionCounter;
    navigate: boolean;
    storageState?: BrowserStorageState;
}

export interface BrowserBackend {
    readonly kind: BrowserBackendKind;
    readonly capabilities: BrowserBackendCapabilities;
    openTarget(params: OpenBrowserTargetParams): Promise<BrowserTargetHandle>;
    close(): Promise<void>;
}

export const PLAYWRIGHT_BACKEND_CAPABILITIES: BrowserBackendCapabilities = {
    supportsPlaywrightCode: true,
    supportsRequestInterception: true,
    supportsStorageStateTransfer: true,
    supportsConsoleCapture: true,
    supportsMultipleTargets: true,
    supportsViewportConfig: true,
    supportsVirtualAuthenticator: true,
};

/**
 * The Chrome Bridge drives a desktop Chrome through the Midscene extension. It exposes
 * no Playwright page, so code steps, request interception, storage-state transfer,
 * console capture, multi-target runs, viewport overrides, and virtual authenticators
 * are all unavailable.
 */
export const CHROME_BRIDGE_BACKEND_CAPABILITIES: BrowserBackendCapabilities = {
    supportsPlaywrightCode: false,
    supportsRequestInterception: false,
    supportsStorageStateTransfer: false,
    supportsConsoleCapture: false,
    supportsMultipleTargets: false,
    supportsViewportConfig: false,
    supportsVirtualAuthenticator: false,
};

export function isBrowserBackendKind(value: unknown): value is BrowserBackendKind {
    return value === 'playwright' || value === 'chrome-bridge';
}

export function toDataUrl(screenshot: BrowserScreenshot): string {
    return `data:${screenshot.mimeType};base64,${screenshot.base64}`;
}
