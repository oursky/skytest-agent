import { describe, expect, it } from 'vitest';

import { buildBrowsers, buildCurrentData } from '@/components/features/test-builder/model/state-utils';
import type { TestStep } from '@/types';

const steps: TestStep[] = [
    { id: 'step-1', target: 'browser_a', action: 'Open the page', type: 'ai-action' },
];

describe('test builder browser state', () => {
    it('keeps the selected browser backend when the form is loaded', () => {
        const browsers = buildBrowsers({
            url: '',
            prompt: '',
            browserConfig: {
                browser_a: {
                    url: 'https://example.com',
                    width: 1280,
                    height: 800,
                    backend: 'chrome-bridge',
                },
            },
        });

        expect(browsers[0]?.config).toMatchObject({ backend: 'chrome-bridge' });
    });

    it('sends the browser backend back in the run payload', () => {
        const browsers = buildBrowsers({
            url: '',
            prompt: '',
            browserConfig: {
                browser_a: {
                    url: 'https://example.com',
                    width: 1280,
                    height: 800,
                    backend: 'chrome-bridge',
                },
            },
        });

        const data = buildCurrentData(browsers, steps, false, 'Case', 'TC-1');

        expect(data.browserConfig?.browser_a).toMatchObject({ backend: 'chrome-bridge' });
    });

    it('defaults to the playwright backend when none is stored', () => {
        const browsers = buildBrowsers({
            url: '',
            prompt: '',
            browserConfig: { browser_a: { url: 'https://example.com', width: 1280, height: 800 } },
        });

        expect((browsers[0]?.config as { backend?: string }).backend).toBeUndefined();
    });
});
