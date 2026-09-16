import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    groupFindFirst: vi.fn(),
    sessionFindFirst: vi.fn(),
    caseFindMany: vi.fn(),
    runCreateMany: vi.fn(),
    createRunSession: vi.fn(),
    resolveConfigs: vi.fn(),
}));

vi.mock('@/lib/core/prisma', () => {
    const prisma = {
        testGroup: { findFirst: mocks.groupFindFirst },
        runSession: { findFirst: mocks.sessionFindFirst },
        testCase: { findMany: mocks.caseFindMany },
        testRun: { createMany: mocks.runCreateMany },
        $queryRaw: vi.fn(),
        $transaction: vi.fn((callback: (client: unknown) => Promise<unknown>) => callback(prisma)),
    };
    return { prisma };
});
vi.mock('@/lib/runtime/run-session-service', () => ({ createRunSession: mocks.createRunSession }));
vi.mock('@/lib/test-config/resolver', async (importOriginal) => ({
    ...await importOriginal<typeof import('@/lib/test-config/resolver')>(),
    resolveConfigs: mocks.resolveConfigs,
}));

const { queueTestGroupRun } = await import('@/lib/test-groups/test-group-service');

describe('queueTestGroupRun random values', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.groupFindFirst.mockResolvedValue({
            id: 'group-1', retryPolicy: 'NONE',
            loginSessions: [{ loginFlowId: 'login-1' }],
            items: [{ testCaseId: 'test-1' }],
        });
        mocks.sessionFindFirst.mockResolvedValue(null);
        mocks.caseFindMany.mockImplementation(async ({ where }: { where: { kind: string; id: { in: string[] } } }) => (
            (where.kind === 'LOGIN_FLOW'
                ? [{ id: 'login-1' }, { id: 'login-2' }]
                : [
                    { id: 'test-1', browserConfig: JSON.stringify({ browser_a: { loginFlowId: 'login-1', reuseGroupSession: true } }) },
                    { id: 'test-2', browserConfig: JSON.stringify({ browser_a: { loginFlowId: 'login-2', reuseGroupSession: true } }) },
                ]).filter((testCase) => where.id.in.includes(testCase.id))
        ));
        mocks.createRunSession.mockResolvedValue('session-1');
        mocks.resolveConfigs.mockImplementation(async (
            _projectId: string, _caseId: string, shared: Map<string, { name: string; type: string; value: string; source: string }>, used: Set<string>,
        ) => {
            let value = shared.get('TIMESTAMP')?.value;
            if (!value) {
                value = used.has('20260916111157') ? '20260916111158' : '20260916111157';
                used.add(value);
            }
            const config = { name: 'TIMESTAMP', type: 'RANDOM_STRING', value, source: 'project' };
            shared.set('TIMESTAMP', config);
            return { allConfigs: [config] };
        });
    });

    it('snapshots one timestamp for a login flow and its test', async () => {
        const result = await queueTestGroupRun('project-1', 'group-1', { triggerSource: 'USER' });

        expect(result.ok).toBe(true);
        const rows = mocks.runCreateMany.mock.calls[0][0].data as Array<{ configurationSnapshot: string }>;
        expect(rows).toHaveLength(2);
        expect(rows.map((row) => JSON.parse(row.configurationSnapshot).resolvedConfigurations[0].value))
            .toEqual(['20260916111157', '20260916111157']);
        expect(mocks.resolveConfigs.mock.calls.map((call) => call[1])).toEqual(['login-1', 'test-1']);
    });

    it('passes static and file configurations from a reused login to its test', async () => {
        mocks.resolveConfigs.mockImplementation(async (_projectId: string, _caseId: string, shared: Map<string, {
            name: string; type: string; value: string; filename?: string; source: string;
        }>) => {
            const variable = shared.get('ACCOUNT') ?? { name: 'ACCOUNT', type: 'VARIABLE', value: 'login-account', source: 'test-case' };
            const file = shared.get('DOCUMENT') ?? { name: 'DOCUMENT', type: 'FILE', value: 'login-file', filename: 'login.pdf', source: 'test-case' };
            shared.set('ACCOUNT', variable);
            shared.set('DOCUMENT', file);
            return { allConfigs: [variable, file] };
        });

        const result = await queueTestGroupRun('project-1', 'group-1', { triggerSource: 'USER' });

        expect(result.ok).toBe(true);
        const rows = mocks.runCreateMany.mock.calls[0][0].data as Array<{ configurationSnapshot: string }>;
        expect(rows.map((row) => JSON.parse(row.configurationSnapshot).resolvedConfigurations))
            .toEqual(Array(2).fill([
                { name: 'ACCOUNT', type: 'VARIABLE', value: 'login-account', source: 'test-case' },
                { name: 'DOCUMENT', type: 'FILE', value: 'login-file', filename: 'login.pdf', source: 'test-case' },
            ]));
    });

    it('keeps independent login sessions distinct and shares each value with its test', async () => {
        mocks.groupFindFirst.mockResolvedValueOnce({
            id: 'group-1', retryPolicy: 'NONE',
            loginSessions: [{ loginFlowId: 'login-1' }, { loginFlowId: 'login-2' }],
            items: [{ testCaseId: 'test-1' }, { testCaseId: 'test-2' }],
        });

        const result = await queueTestGroupRun('project-1', 'group-1', { triggerSource: 'USER' });

        expect(result.ok).toBe(true);
        const rows = mocks.runCreateMany.mock.calls[0][0].data as Array<{ configurationSnapshot: string }>;
        expect(rows.map((row) => JSON.parse(row.configurationSnapshot).resolvedConfigurations[0].value))
            .toEqual(['20260916111157', '20260916111158', '20260916111157', '20260916111158']);
    });

    it('allows two reused login sessions when the test does not read their conflicting variable', async () => {
        mocks.groupFindFirst.mockResolvedValueOnce({
            id: 'group-1', retryPolicy: 'NONE',
            loginSessions: [{ loginFlowId: 'login-1' }, { loginFlowId: 'login-2' }],
            items: [{ testCaseId: 'test-1' }],
        });
        mocks.caseFindMany.mockImplementation(async ({ where }: { where: { kind: string } }) => (
            where.kind === 'LOGIN_FLOW'
                ? [{ id: 'login-1' }, { id: 'login-2' }]
                : [{ id: 'test-1', browserConfig: JSON.stringify({
                    browser_a: { loginFlowId: 'login-1', reuseGroupSession: true },
                    browser_b: { loginFlowId: 'login-2', reuseGroupSession: true },
                }) }]
        ));

        const result = await queueTestGroupRun('project-1', 'group-1', { triggerSource: 'USER' });

        expect(result.ok).toBe(true);
        expect(mocks.runCreateMany.mock.calls[0][0].data).toHaveLength(3);
    });

    it('rejects a test that reads a conflicting value from two reused login sessions', async () => {
        mocks.groupFindFirst.mockResolvedValueOnce({
            id: 'group-1', retryPolicy: 'NONE',
            loginSessions: [{ loginFlowId: 'login-1' }, { loginFlowId: 'login-2' }],
            items: [{ testCaseId: 'test-1' }],
        });
        mocks.caseFindMany.mockImplementation(async ({ where }: { where: { kind: string } }) => (
            where.kind === 'LOGIN_FLOW'
                ? [{ id: 'login-1' }, { id: 'login-2' }]
                : [{
                    id: 'test-1', url: null, prompt: null,
                    steps: JSON.stringify([{ id: 'step-1', target: 'browser_a', type: 'playwright-code', action: 'console.log(vars["TIMESTAMP"])' }]),
                    browserConfig: JSON.stringify({
                        browser_a: { loginFlowId: 'login-1', reuseGroupSession: true },
                        browser_b: { loginFlowId: 'login-2', reuseGroupSession: true },
                    }),
                }]
        ));

        const result = await queueTestGroupRun('project-1', 'group-1', { triggerSource: 'USER' });

        expect(result).toMatchObject({ ok: false, status: 400 });
        expect(mocks.runCreateMany).not.toHaveBeenCalled();
    });
});
