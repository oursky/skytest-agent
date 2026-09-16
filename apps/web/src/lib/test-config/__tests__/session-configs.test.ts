import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveSessionConfigs } from '../session-configs';
import { buildResolvedConfigMapsFromSnapshot, parseConfigurationSnapshot } from '@/lib/runtime/local-browser-runner-parsers';
import { substituteAll } from '../substitution';

const mocks = vi.hoisted(() => ({ projectConfigs: vi.fn(), caseConfigs: vi.fn() }));
vi.mock('@/lib/core/prisma', () => ({ prisma: {
    projectConfig: { findMany: mocks.projectConfigs },
    testCaseConfig: { findMany: mocks.caseConfigs },
} }));

const instructions = (action: string) => ({
    url: null, prompt: null, browserConfig: null,
    steps: JSON.stringify([{ type: 'playwright-code', action }]),
});

describe('session configuration snapshots', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-09-16T11:11:57Z'));
        mocks.projectConfigs.mockReset().mockResolvedValue([]);
        mocks.caseConfigs.mockReset().mockResolvedValue([]);
    });
    afterEach(() => vi.useRealTimers());

    it.each(['TIMESTAMP_DATETIME', 'TIMESTAMP_UNIX', 'UUID'])('preserves %s through login, test and snapshot loading', async (value) => {
        mocks.projectConfigs.mockResolvedValue([{ name: 'STAMP', type: 'RANDOM_STRING', value, masked: false }]);
        const results = await resolveSessionConfigs('project', [
            { testCaseId: 'login' }, { testCaseId: 'test', loginFlowIds: ['login'] },
        ]);
        const snapshots = results.map((result) => buildResolvedConfigMapsFromSnapshot(parseConfigurationSnapshot(
            JSON.stringify({ resolvedConfigurations: result.allConfigs }),
        )));
        expect(snapshots[0]?.resolvedVariables.STAMP).toBeTruthy();
        expect(snapshots[1]?.resolvedVariables.STAMP).toBe(snapshots[0]?.resolvedVariables.STAMP);
        expect(mocks.projectConfigs).toHaveBeenCalledTimes(1);
    });

    it('keeps credentials and random values independent in multiple login flows', async () => {
        mocks.projectConfigs.mockResolvedValue([{ name: 'STAMP', type: 'RANDOM_STRING', value: 'TIMESTAMP_DATETIME', masked: false }]);
        mocks.caseConfigs.mockImplementation(async ({ where }: { where: { testCaseId: string } }) => where.testCaseId.startsWith('login')
            ? [{ name: 'EMAIL', type: 'VARIABLE', value: `${where.testCaseId}@example.com`, masked: false }]
            : []);

        const results = await resolveSessionConfigs('project', [
            { testCaseId: 'login-a' }, { testCaseId: 'login-b' },
            { testCaseId: 'test', loginFlowIds: ['login-a', 'login-b'], instructions: instructions('await page.title()') },
        ]);

        expect(results[0].variables.EMAIL).toBe('login-a@example.com');
        expect(results[1].variables.EMAIL).toBe('login-b@example.com');
        expect(results[0].variables.STAMP).not.toBe(results[1].variables.STAMP);
        expect(results[2].variables.EMAIL).toBeUndefined();
    });

    it.each(['console.log(vars.EMAIL)', 'console.log(vars[key])'])('names conflicting configs for %s', async (action) => {
        mocks.caseConfigs.mockImplementation(async ({ where }: { where: { testCaseId: string } }) => [
            { name: 'EMAIL', type: 'VARIABLE', value: where.testCaseId, masked: false },
        ]);
        await expect(resolveSessionConfigs('project', [
            { testCaseId: 'login-a' }, { testCaseId: 'login-b' },
            { testCaseId: 'test', loginFlowIds: ['login-a', 'login-b'], instructions: instructions(action) },
        ])).rejects.toThrow('EMAIL');
    });

    it('preserves file aliases across snapshot serialization and substitution', async () => {
        mocks.caseConfigs.mockResolvedValueOnce([
            { name: 'DOCUMENT', type: 'FILE', value: '/uploads/invoice.pdf', filename: 'invoice.pdf', masked: false },
        ]);
        const results = await resolveSessionConfigs('project', [
            { testCaseId: 'login' }, { testCaseId: 'test', loginFlowIds: ['login'] },
        ]);
        const loaded = buildResolvedConfigMapsFromSnapshot(parseConfigurationSnapshot(JSON.stringify({ resolvedConfigurations: results[1].allConfigs })))!;
        expect(substituteAll('{{file:invoice.pdf}} {{file:DOCUMENT}}', loaded.resolvedVariables, loaded.resolvedFiles))
            .toBe('/uploads/invoice.pdf /uploads/invoice.pdf');
    });

    it('rejects conflicting files referenced by filename in reused sessions', async () => {
        mocks.caseConfigs.mockImplementation(async ({ where }: { where: { testCaseId: string } }) => [
            { name: 'DOCUMENT', type: 'FILE', value: where.testCaseId, filename: 'invoice.pdf', masked: false },
        ]);
        await expect(resolveSessionConfigs('project', [
            { testCaseId: 'login-a' }, { testCaseId: 'login-b' },
            { testCaseId: 'test', loginFlowIds: ['login-a', 'login-b'], instructions: instructions('Upload {{file:invoice.pdf}}') },
        ])).rejects.toThrow('DOCUMENT');
    });

    it('applies later masking to earlier login snapshots', async () => {
        mocks.caseConfigs.mockImplementation(async ({ where }: { where: { testCaseId: string } }) => [
            { name: 'TOKEN', type: 'VARIABLE', value: 'shared-token', masked: where.testCaseId === 'test' },
        ]);
        const results = await resolveSessionConfigs('project', [
            { testCaseId: 'login' }, { testCaseId: 'test', loginFlowIds: ['login'] },
        ]);
        expect(results.map((result) => JSON.parse(JSON.stringify(result.allConfigs))[0].masked)).toEqual([true, true]);
    });

    it('shares only the linked login scope with each grouped test', async () => {
        mocks.projectConfigs.mockResolvedValue([{ name: 'STAMP', type: 'RANDOM_STRING', value: 'TIMESTAMP_UNIX', masked: false }]);
        const results = await resolveSessionConfigs('project', [
            { testCaseId: 'login-a' }, { testCaseId: 'login-b' },
            { testCaseId: 'test-a', loginFlowIds: ['login-a'] },
            { testCaseId: 'test-b', loginFlowIds: ['login-b'] },
        ]);
        expect(results[2].variables.STAMP).toBe(results[0].variables.STAMP);
        expect(results[3].variables.STAMP).toBe(results[1].variables.STAMP);
        expect(results[0].variables.STAMP).not.toBe(results[1].variables.STAMP);
    });

    it.each(['VARIABLE', 'URL', 'APP_ID', 'FILE'] as const)('allows a test to override an unused project %s default', async (type) => {
        mocks.projectConfigs.mockResolvedValue([{ name: 'SETTING', type, value: 'default-value', filename: type === 'FILE' ? 'default.pdf' : null }]);
        mocks.caseConfigs.mockResolvedValueOnce([]).mockResolvedValueOnce([
            { name: 'SETTING', type, value: 'test-value', filename: type === 'FILE' ? 'test.pdf' : null },
        ]);
        const results = await resolveSessionConfigs('project', [
            { testCaseId: 'login' }, { testCaseId: 'test', loginFlowIds: ['login'] },
        ]);
        expect(results[0].allConfigs[0].value).toBe('default-value');
        expect(results[1].allConfigs[0].value).toBe('test-value');
        if (type === 'FILE') expect(results[1].files['test.pdf']).toBe('test-value');
    });

    it.each(['VARIABLE', 'FILE'] as const)('gives an explicit login %s precedence over the project default', async (type) => {
        mocks.projectConfigs.mockResolvedValue([{ name: 'SETTING', type, value: 'default-value', filename: type === 'FILE' ? 'default.pdf' : null }]);
        mocks.caseConfigs.mockResolvedValueOnce([
            { name: 'SETTING', type, value: 'login-value', filename: type === 'FILE' ? 'login.pdf' : null },
        ]);
        const results = await resolveSessionConfigs('project', [
            { testCaseId: 'login' }, { testCaseId: 'test', loginFlowIds: ['login'] },
        ]);
        expect(results.map((result) => result.allConfigs[0].value)).toEqual(['login-value', 'login-value']);
        if (type === 'FILE') expect(results[1].files['login.pdf']).toBe('login-value');
    });

    it.each(['TIMESTAMP_UNIX', 'TIMESTAMP_DATETIME'])('rejects an explicit UUID override of inherited %s', async (value) => {
        mocks.caseConfigs.mockResolvedValueOnce([{ name: 'STAMP', type: 'RANDOM_STRING', value }])
            .mockResolvedValueOnce([{ name: 'STAMP', type: 'RANDOM_STRING', value: 'UUID' }]);
        await expect(resolveSessionConfigs('project', [
            { testCaseId: 'login' }, { testCaseId: 'test', loginFlowIds: ['login'] },
        ])).rejects.toThrow('STAMP');
    });

    it('reuses an identical explicit random generator', async () => {
        mocks.caseConfigs.mockResolvedValue([{ name: 'STAMP', type: 'RANDOM_STRING', value: 'UUID' }]);
        const results = await resolveSessionConfigs('project', [
            { testCaseId: 'login' }, { testCaseId: 'test', loginFlowIds: ['login'] },
        ]);
        expect(results[0].variables.STAMP).toMatch(/^[0-9a-f]{32}$/);
        expect(results[1].variables.STAMP).toBe(results[0].variables.STAMP);
    });
});
