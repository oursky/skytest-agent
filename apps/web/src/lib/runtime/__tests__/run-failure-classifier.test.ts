import { describe, expect, it } from 'vitest';
import { ConfigurationError, InvalidAiApiKeyError, PlaywrightCodeError } from '@/lib/core/errors';
import { classifyRunFailure } from '@/lib/runtime/run-failure-classifier';
import type { BrowserNetworkGuardSummary } from '@/lib/runtime/browser-network-guard';

function createSummary(overrides?: Partial<BrowserNetworkGuardSummary>): BrowserNetworkGuardSummary {
    return {
        targetId: 'browser_a',
        blockedRequestCount: 0,
        dnsLookupFailureCount: 0,
        blockedByCode: {},
        blockedByReason: {},
        blockedByHostname: {},
        ...overrides,
    };
}

describe('classifyRunFailure', () => {
    it('classifies an AI provider rejection as a configuration problem', () => {
        const result = classifyRunFailure(
            new Error('AI model request failed after 1 retry: 401 Invalid API key: this is not an OpenRouter API key')
        );
        expect(result.code).toBe('AI_KEY_INVALID_FORMAT');
        expect(result.category).toBe('CONFIGURATION');
    });

    it('classifies DNS failures from message content', () => {
        const result = classifyRunFailure(new Error('DNS lookup failed while loading page'));
        expect(result).toEqual({
            code: 'DNS_RESOLUTION_FAILED',
            category: 'INFRA_NETWORK',
        });
    });

    it('classifies DNS failures from network guard summaries', () => {
        const result = classifyRunFailure(new Error('element not found'), {
            networkGuardSummaries: [createSummary({ dnsLookupFailureCount: 2, blockedRequestCount: 2 })],
        });

        expect(result).toEqual({
            code: 'DNS_RESOLUTION_FAILED',
            category: 'INFRA_NETWORK',
        });
    });

    it('classifies Playwright assertion errors distinctly', () => {
        const originalError = new Error('expect(locator).toBeVisible() failed');
        const error = new PlaywrightCodeError('Playwright code execution failed', 0, 'await expect(...);', originalError);
        const result = classifyRunFailure(error);

        expect(result).toEqual({
            code: 'PLAYWRIGHT_ASSERTION_FAILED',
            category: 'TEST_ASSERTION',
        });
    });

    it('classifies AI assertion failures distinctly from Playwright assertion failures', () => {
        const result = classifyRunFailure(new Error(
            'Verification failed.\nStep: verify that "Welcome" is visible\nReason: Expected to find exact text "Welcome".'
        ));

        expect(result).toEqual({
            code: 'AI_ASSERTION_FAILED',
            category: 'TEST_ASSERTION',
        });
    });

    it('classifies non-assertion Playwright code errors as script failures', () => {
        const error = new PlaywrightCodeError('Playwright code execution failed: TypeError', 0, 'await page.foo();');
        const result = classifyRunFailure(error);

        expect(result).toEqual({
            code: 'PLAYWRIGHT_CODE_FAILED',
            category: 'TEST_SCRIPT',
        });
    });

    it('classifies configuration errors', () => {
        const result = classifyRunFailure(new ConfigurationError('Invalid URL', 'url'));
        expect(result).toEqual({
            code: 'CONFIGURATION_ERROR',
            category: 'CONFIGURATION',
        });
    });

    it('classifies invalid AI key format errors distinctly', () => {
        const result = classifyRunFailure(new InvalidAiApiKeyError('non_ascii', 'invalid key format'));
        expect(result).toEqual({
            code: 'AI_KEY_INVALID_FORMAT',
            category: 'CONFIGURATION',
        });
    });

    it('classifies timeout failures from explicit timeout signal', () => {
        const result = classifyRunFailure(new Error('ignored'), { timedOut: true });
        expect(result).toEqual({
            code: 'TEST_TIMEOUT',
            category: 'TIMEOUT',
        });
    });
});
