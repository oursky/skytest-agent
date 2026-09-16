import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/test-runs/dispatch/route';
import { queueTestCaseRun } from '@/lib/mcp/run-execution';
import { buildResolvedConfigMapsFromSnapshot, parseConfigurationSnapshot } from '@/lib/runtime/local-browser-runner-parsers';

const mocks = vi.hoisted(() => ({
    projectConfigs: vi.fn(), caseConfigs: vi.fn(), testCase: vi.fn(), createRun: vi.fn(),
    createSession: vi.fn(), loginIds: vi.fn(), runtimeConfig: vi.fn(),
}));
vi.mock('@/lib/core/prisma', () => ({ prisma: {
    projectConfig: { findMany: mocks.projectConfigs, upsert: vi.fn() },
    testCaseConfig: { findMany: mocks.caseConfigs },
    testCase: { findUnique: mocks.testCase },
    testRun: { create: mocks.createRun },
    user: { findUnique: vi.fn(async () => ({ email: 'runner@example.com' })) },
    testCaseFile: { findMany: vi.fn(async () => []) },
} }));
vi.mock('@/lib/security/auth', () => ({ verifyAuth: vi.fn(async () => ({ sub: 'user' })), resolveUserId: vi.fn(async () => 'user') }));
vi.mock('@/lib/security/permissions', () => ({ isProjectMember: vi.fn(async () => true) }));
vi.mock('@/lib/security/url-security', () => ({ validateTargetUrl: vi.fn(() => ({ valid: true })) }));
vi.mock('@/lib/runtime/run-session-service', () => ({ createRunSession: mocks.createSession, resolveLoginFlowIds: mocks.loginIds }));
vi.mock('@/lib/runtime/runtime-config-loader', () => ({ loadRuntimeConfigForCwd: mocks.runtimeConfig }));
vi.mock('@/lib/runtime/instance-identity', () => ({ ensureRuntimeInstanceIdentity: vi.fn(async () => ({ instanceId: 'instance' })) }));

const browserConfig = { browser_a: { type: 'browser', url: 'https://example.com', width: 1280, height: 800 } };
const request = { testCaseId: 'test', url: 'https://example.com', prompt: 'Check page', browserConfig };

async function dispatch(channel: 'web' | 'mcp', prompt = request.prompt) {
    if (channel === 'mcp') {
        const result = await queueTestCaseRun('user', 'test', { prompt });
        return { ok: result.ok, error: result.ok ? undefined : result.failure.error };
    }
    const response = await POST(new Request('http://localhost/api/test-runs/dispatch', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...request, prompt }),
    }));
    const body = await response.json();
    return { ok: response.ok, error: body.error, status: response.status };
}

function savedConfigs() {
    return mocks.createRun.mock.calls.map(([{ data }]) => parseConfigurationSnapshot(data.configurationSnapshot));
}

describe.each(['web', 'mcp'] as const)('%s session configuration dispatch', (channel) => {
    beforeEach(() => {
        vi.resetAllMocks();
        mocks.projectConfigs.mockResolvedValue([]);
        mocks.caseConfigs.mockResolvedValue([]);
        mocks.loginIds.mockResolvedValue(['login-a']);
        mocks.createSession.mockResolvedValue('session');
        mocks.createRun.mockResolvedValue({ id: 'run', status: 'QUEUED' });
        mocks.runtimeConfig.mockRejectedValue(new Error('Missing runtime config: test'));
        mocks.testCase.mockResolvedValue({
            id: 'test', projectId: 'project', url: request.url, prompt: request.prompt,
            steps: '[]', browserConfig: JSON.stringify(browserConfig), files: [],
            project: { id: 'project', teamId: 'team', team: { openRouterKeyEncrypted: 'key', memberships: [{ id: 'member' }] } },
        });
    });

    it('queues identical timestamp snapshots for login and test using the real resolver', async () => {
        mocks.projectConfigs.mockResolvedValue([{ name: 'STAMP', type: 'RANDOM_STRING', value: 'TIMESTAMP_DATETIME', masked: false }]);
        expect((await dispatch(channel)).ok).toBe(true);
        const loaded = savedConfigs().map(buildResolvedConfigMapsFromSnapshot);
        expect(loaded).toHaveLength(2);
        expect(loaded[0]?.resolvedVariables.STAMP).toMatch(/^\d{14}$/);
        expect(loaded[1]?.resolvedVariables.STAMP).toBe(loaded[0]?.resolvedVariables.STAMP);
    });

    it('keeps two login credentials isolated', async () => {
        mocks.loginIds.mockResolvedValue(['login-a', 'login-b']);
        mocks.caseConfigs.mockImplementation(async ({ where }: { where: { testCaseId: string } }) => where.testCaseId.startsWith('login')
            ? [{ name: 'EMAIL', type: 'VARIABLE', value: `${where.testCaseId}@example.com`, masked: false }]
            : []);
        expect((await dispatch(channel)).ok).toBe(true);
        const loaded = savedConfigs().map(buildResolvedConfigMapsFromSnapshot);
        expect(loaded[0]?.resolvedVariables.EMAIL).toBe('login-a@example.com');
        expect(loaded[1]?.resolvedVariables.EMAIL).toBe('login-b@example.com');
    });

    it('rejects incompatible file overrides before creating any runs', async () => {
        mocks.caseConfigs.mockImplementation(async ({ where }: { where: { testCaseId: string } }) => [
            { name: 'DOCUMENT', type: 'FILE', value: 'upload', filename: `${where.testCaseId}.pdf`, masked: false },
        ]);
        const result = await dispatch(channel);
        expect(result.ok).toBe(false);
        expect(result.error).toContain('DOCUMENT');
        expect(mocks.createSession).not.toHaveBeenCalled();
        expect(mocks.createRun).not.toHaveBeenCalled();
    });

    it('accepts ordinary project-default overrides with a login prefix', async () => {
        mocks.projectConfigs.mockResolvedValue([{ name: 'ORDER_PREFIX', type: 'VARIABLE', value: 'default-prefix' }]);
        mocks.caseConfigs.mockImplementation(async ({ where }: { where: { testCaseId: string } }) => where.testCaseId === 'test'
            ? [{ name: 'ORDER_PREFIX', type: 'VARIABLE', value: 'special-prefix' }]
            : []);
        expect((await dispatch(channel)).ok).toBe(true);
        const loaded = savedConfigs().map(buildResolvedConfigMapsFromSnapshot);
        expect(loaded[0]?.resolvedVariables.ORDER_PREFIX).toBe('default-prefix');
        expect(loaded[1]?.resolvedVariables.ORDER_PREFIX).toBe('special-prefix');
    });

    it('rejects mismatched random generators before queueing', async () => {
        mocks.caseConfigs.mockImplementation(async ({ where }: { where: { testCaseId: string } }) => [
            { name: 'STAMP', type: 'RANDOM_STRING', value: where.testCaseId === 'test' ? 'UUID' : 'TIMESTAMP_UNIX' },
        ]);
        const result = await dispatch(channel);
        expect(result.ok).toBe(false);
        expect(result.error).toContain('STAMP');
        expect(mocks.createSession).not.toHaveBeenCalled();
        expect(mocks.createRun).not.toHaveBeenCalled();
    });

    it('rejects an ambiguous reference across login sessions and names the conflict', async () => {
        mocks.loginIds.mockResolvedValue(['login-a', 'login-b']);
        mocks.caseConfigs.mockImplementation(async ({ where }: { where: { testCaseId: string } }) => [
            { name: 'EMAIL', type: 'VARIABLE', value: where.testCaseId, masked: false },
        ]);
        const result = await dispatch(channel, 'Check {{EMAIL}}');
        expect(result.ok).toBe(false);
        expect(result.error).toContain('EMAIL');
        expect(mocks.createSession).not.toHaveBeenCalled();
    });

    it.each(['login-a', 'test'])('handles a resolver failure in %s without partial queueing', async (failedCase) => {
        mocks.caseConfigs.mockImplementation(async ({ where }: { where: { testCaseId: string } }) => {
            if (where.testCaseId === failedCase) throw new Error('database unavailable');
            return [];
        });
        expect(await dispatch(channel)).toMatchObject({ ok: false, error: 'Unable to resolve run configurations. Please retry.' });
        expect(mocks.createSession).not.toHaveBeenCalled();
        expect(mocks.createRun).not.toHaveBeenCalled();
    });

    it('masks the login snapshot when the test marks a shared name secret', async () => {
        mocks.caseConfigs.mockImplementation(async ({ where }: { where: { testCaseId: string } }) => [
            { name: 'ACCOUNT', type: 'VARIABLE', value: 'secret-value', masked: where.testCaseId === 'test' },
        ]);
        if (channel === 'web') mocks.runtimeConfig.mockResolvedValue({ runtime: { env: { ACCOUNT: 'env-secret' } } });
        expect((await dispatch(channel)).ok).toBe(true);
        expect(savedConfigs().map((snapshot) => snapshot.resolvedConfigurations?.[0].masked)).toEqual([true, true]);
    });
});
