import { describe, expect, it } from 'vitest';
import {
    buildRunUrl,
    resolveSlackAppBaseUrlFromEnv,
} from '@/lib/integrations/slack/message';

describe('slack message', () => {
    it('builds run urls with trimmed base url and encoded path segments', () => {
        const url = buildRunUrl({
            appBaseUrl: ' https://skytest.example.com/ ',
            testCaseId: 'TC 1/alpha',
            runId: 'run/42',
        });

        expect(url).toBe('https://skytest.example.com/test-cases/TC%201%2Falpha/history/run%2F42');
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

    it('resolves base url from SKYTEST_BASE_URL first', () => {
        const previousSkytestBaseUrl = process.env.SKYTEST_BASE_URL;

        process.env.SKYTEST_BASE_URL = 'https://skytest.example.com';

        expect(resolveSlackAppBaseUrlFromEnv()).toBe('https://skytest.example.com');

        process.env.SKYTEST_BASE_URL = previousSkytestBaseUrl;
    });

    it('returns null when SKYTEST_BASE_URL is unset', () => {
        const previousSkytestBaseUrl = process.env.SKYTEST_BASE_URL;

        delete process.env.SKYTEST_BASE_URL;

        expect(resolveSlackAppBaseUrlFromEnv()).toBeNull();

        process.env.SKYTEST_BASE_URL = previousSkytestBaseUrl;
    });
});
