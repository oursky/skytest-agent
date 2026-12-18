import { describe, expect, it } from 'vitest';
import {
    buildRunUrl,
    resolveSlackAppBaseUrlFromEnv,
} from '@/lib/integrations/slack/message';

describe('slack message', () => {
    it('builds run urls with trimmed base url and encoded path segments', () => {
        const url = buildRunUrl({
            appBaseUrl: ' https://greentest.example.com/ ',
            testCaseId: 'TC 1/alpha',
            runId: 'run/42',
        });

        expect(url).toBe('https://greentest.example.com/test-cases/TC%201%2Falpha/history/run%2F42');
    });

    it('returns null when base url is unavailable', () => {
        expect(buildRunUrl({
            appBaseUrl: null,
            testCaseId: 'tc-1',
            runId: 'run-1',
        })).toBeNull();

        expect(buildRunUrl({
            appBaseUrl: '   ',
            testCaseId: 'tc-1',
            runId: 'run-1',
        })).toBeNull();
    });

    it('resolves base url from GREENTEST_BASE_URL first', () => {
        const previousGreenTestBaseUrl = process.env.GREENTEST_BASE_URL;

        process.env.GREENTEST_BASE_URL = 'https://greentest.example.com';

        expect(resolveSlackAppBaseUrlFromEnv()).toBe('https://greentest.example.com');

        process.env.GREENTEST_BASE_URL = previousGreenTestBaseUrl;
    });

    it('returns null when GREENTEST_BASE_URL is unset', () => {
        const previousGreenTestBaseUrl = process.env.GREENTEST_BASE_URL;

        delete process.env.GREENTEST_BASE_URL;

        expect(resolveSlackAppBaseUrlFromEnv()).toBeNull();

        process.env.GREENTEST_BASE_URL = previousGreenTestBaseUrl;
    });
});
