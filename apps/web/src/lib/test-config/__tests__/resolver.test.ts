import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ResolvedConfig } from '@/types';
import type { ConfigResolutionContext } from '../resolver';

const mocks = vi.hoisted(() => ({
    projectConfigFindMany: vi.fn(),
    testCaseConfigFindMany: vi.fn(),
}));

vi.mock('@/lib/core/prisma', () => ({
    prisma: {
        projectConfig: {
            findMany: mocks.projectConfigFindMany,
        },
        testCaseConfig: {
            findMany: mocks.testCaseConfigFindMany,
        },
    },
}));

const { resolveConfigs } = await import('@/lib/test-config/resolver');

describe('resolveConfigs random string generation', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-04-01T09:08:07.456'));

        mocks.projectConfigFindMany.mockReset();
        mocks.testCaseConfigFindMany.mockReset();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('generates TIMESTAMP_DATETIME values in YYYYMMDDhhmmss format without milliseconds', async () => {
        mocks.projectConfigFindMany.mockResolvedValue([
            {
                name: 'TS_1',
                type: 'RANDOM_STRING',
                value: 'TIMESTAMP_DATETIME',
                masked: false,
                filename: null,
                createdAt: new Date('2026-04-01T09:00:00.000'),
            },
            {
                name: 'TS_2',
                type: 'RANDOM_STRING',
                value: 'TIMESTAMP_DATETIME',
                masked: false,
                filename: null,
                createdAt: new Date('2026-04-01T09:00:01.000'),
            },
        ]);
        mocks.testCaseConfigFindMany.mockResolvedValue([]);

        const resolved = await resolveConfigs('project-1');

        expect(resolved.variables.TS_1).toBe('20260401090807');
        expect(resolved.variables.TS_2).toBe('20260401090808');
        expect(resolved.variables.TS_1).toMatch(/^\d{14}$/);
        expect(resolved.variables.TS_2).toMatch(/^\d{14}$/);
    });

    it('reuses a named random value across members of one run session', async () => {
        mocks.projectConfigFindMany.mockResolvedValue([{
            name: 'TIMESTAMP', type: 'RANDOM_STRING', value: 'TIMESTAMP_DATETIME',
            masked: false, filename: null,
        }]);
        mocks.testCaseConfigFindMany.mockResolvedValue([]);
        const sharedValues = new Map<string, ResolvedConfig>();

        const login = await resolveConfigs('project-1', 'login-1', sharedValues);
        vi.setSystemTime(new Date('2026-04-01T09:08:08.456'));
        const test = await resolveConfigs('project-1', 'test-1', sharedValues);

        expect(login.variables.TIMESTAMP).toBe('20260401090807');
        expect(test.variables.TIMESTAMP).toBe(login.variables.TIMESTAMP);
    });

    it.each(['VARIABLE', 'URL', 'APP_ID'] as const)('rejects an incompatible explicit %s override', async (type) => {
        mocks.projectConfigFindMany.mockResolvedValue([]);
        mocks.testCaseConfigFindMany
            .mockResolvedValueOnce([{ name: 'SHARED', type, value: 'login-value', masked: false, filename: null }])
            .mockResolvedValueOnce([{ name: 'SHARED', type, value: 'test-value', masked: true, filename: null }]);
        const shared = new Map<string, ResolvedConfig>();

        await resolveConfigs('project-1', 'login-1', shared);
        await expect(resolveConfigs('project-1', 'test-1', shared)).rejects.toThrow('SHARED');
    });

    it('rejects a file override instead of losing its filename alias', async () => {
        mocks.projectConfigFindMany.mockResolvedValue([]);
        mocks.testCaseConfigFindMany
            .mockResolvedValueOnce([{ name: 'DOCUMENT', type: 'FILE', value: 'login-file', filename: 'login.pdf', masked: false }])
            .mockResolvedValueOnce([{ name: 'DOCUMENT', type: 'FILE', value: 'test-file', filename: 'test.pdf', masked: false }]);
        const shared = new Map<string, ResolvedConfig>();

        await resolveConfigs('project-1', 'login-1', shared);
        await expect(resolveConfigs('project-1', 'test-1', shared)).rejects.toThrow('DOCUMENT');
    });

    it('carries a login-only variable into the test snapshot', async () => {
        mocks.projectConfigFindMany.mockResolvedValue([]);
        mocks.testCaseConfigFindMany
            .mockResolvedValueOnce([{ name: 'LOGIN_EMAIL', type: 'VARIABLE', value: 'user@example.com', masked: true, filename: null }])
            .mockResolvedValueOnce([]);
        const shared = new Map<string, ResolvedConfig>();

        await resolveConfigs('project-1', 'login-1', shared);
        const test = await resolveConfigs('project-1', 'test-1', shared);

        expect(test.variables.LOGIN_EMAIL).toBe('user@example.com');
        expect(test.allConfigs[0]).toMatchObject({ name: 'LOGIN_EMAIL', masked: true });
    });

    it('keeps independent scopes unique when they generate in the same second', async () => {
        mocks.projectConfigFindMany.mockResolvedValue([{
            name: 'TIMESTAMP', type: 'RANDOM_STRING', value: 'TIMESTAMP_DATETIME',
            masked: false, filename: null,
        }]);
        mocks.testCaseConfigFindMany.mockResolvedValue([]);
        const used = new Set<string>();

        const first = await resolveConfigs('project-1', 'login-1', new Map(), used);
        const second = await resolveConfigs('project-1', 'login-2', new Map(), used);

        expect(first.variables.TIMESTAMP).toBe('20260401090807');
        expect(second.variables.TIMESTAMP).toBe('20260401090808');
    });

    it('advances Unix timestamps when independent scopes generate in one millisecond', async () => {
        mocks.projectConfigFindMany.mockResolvedValue([{
            name: 'TIMESTAMP', type: 'RANDOM_STRING', value: 'TIMESTAMP_UNIX',
            masked: false, filename: null,
        }]);
        mocks.testCaseConfigFindMany.mockResolvedValue([]);
        const used = new Set<string>();

        const first = await resolveConfigs('project-1', 'login-1', new Map(), used);
        const second = await resolveConfigs('project-1', 'login-2', new Map(), used);

        expect(Number(second.variables.TIMESTAMP)).toBe(Number(first.variables.TIMESTAMP) + 1);
    });

    it('rejects reuse of a config cache for another project', async () => {
        mocks.projectConfigFindMany.mockResolvedValue([]);
        const context: ConfigResolutionContext = {};
        await resolveConfigs('project-1', undefined, undefined, undefined, context);
        await expect(resolveConfigs('project-2', undefined, undefined, undefined, context)).rejects.toThrow('project');
        expect(mocks.projectConfigFindMany).toHaveBeenCalledTimes(1);
    });
});
