import { describe, expect, it } from 'vitest';
import { referencesAnyVariable } from '@/lib/test-config/variable-references';

const names = new Set(['TIMESTAMP']);

describe('referencesAnyVariable', () => {
    it('detects file references by config name', () => {
        expect(referencesAnyVariable({ url: null, prompt: null, browserConfig: null, steps: JSON.stringify([
            { type: 'ai-action', action: 'Upload {{file:DOCUMENT}}' },
        ]) }, new Set(['DOCUMENT']))).toBe(true);
    });
    it('finds placeholders in URLs and AI steps', () => {
        expect(referencesAnyVariable({ url: '/{{TIMESTAMP}}', prompt: null, browserConfig: null, steps: null }, names)).toBe(true);
        expect(referencesAnyVariable({
            url: null, prompt: null, browserConfig: null,
            steps: JSON.stringify([{ type: 'ai-action', action: 'Verify {{TIMESTAMP}}' }]),
        }, names)).toBe(true);
    });

    it('finds literal and dynamic Playwright variable access', () => {
        for (const action of ['vars["TIMESTAMP"]', "vars['TIMESTAMP']", 'vars.TIMESTAMP', 'vars[name]']) {
            expect(referencesAnyVariable({
                url: null, prompt: null, browserConfig: null,
                steps: JSON.stringify([{ type: 'playwright-code', action }]),
            }, names)).toBe(true);
        }
    });

    it('ignores unrelated variables', () => {
        expect(referencesAnyVariable({
            url: null, prompt: null, browserConfig: null,
            steps: JSON.stringify([{ type: 'playwright-code', action: 'console.log(vars["OTHER"])' }]),
        }, names)).toBe(false);
        expect(referencesAnyVariable({
            url: null, prompt: null, browserConfig: null,
            steps: JSON.stringify([{ type: 'playwright-code', action: 'console.log("vars")' }]),
        }, names)).toBe(false);
    });
});
