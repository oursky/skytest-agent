import { config } from '@/config/app';
import { getErrorMessage } from '@/lib/core/errors';
import { toDataUrl, type BrowserScreenshot, type BrowserTargetHandle } from '@/lib/runtime/browser-backend';
import type { TestEvent } from '@/types';

export interface BrowserScreenshotLogger {
    (message: string, level?: 'info' | 'error' | 'success', browserId?: string): void;
}

export function emitBrowserScreenshot(
    screenshot: BrowserScreenshot | null,
    label: string,
    onEvent: (event: TestEvent) => void,
    browserId?: string
): void {
    if (!screenshot) {
        return;
    }
    onEvent({
        type: 'screenshot',
        data: { src: toDataUrl(screenshot), label },
        browserId,
        timestamp: Date.now(),
    });
}

export async function captureBrowserTargetScreenshot(
    handle: BrowserTargetHandle,
    label: string,
    onEvent: (event: TestEvent) => void,
    log: BrowserScreenshotLogger,
    browserId?: string
): Promise<void> {
    try {
        const screenshot = await handle.screenshot();
        emitBrowserScreenshot(screenshot, label, onEvent, browserId);
    } catch (error) {
        log(`Failed to capture screenshot: ${getErrorMessage(error)}`, 'error', browserId);
    }
}

export function toPngDataUrl(base64: string): string {
    const trimmed = base64.trim();
    if (trimmed.startsWith('data:image/')) {
        return trimmed;
    }
    return `data:image/png;base64,${trimmed.replace(/\s+/g, '')}`;
}

export function screenshotMimeType(): string {
    return config.test.screenshot.type === 'jpeg' ? 'image/jpeg' : `image/${config.test.screenshot.type}`;
}
