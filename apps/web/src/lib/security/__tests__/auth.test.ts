import { beforeEach, describe, expect, it, vi } from 'vitest';

const { createRemoteJWKSet, jwtVerify } = vi.hoisted(() => ({
    createRemoteJWKSet: vi.fn(),
    jwtVerify: vi.fn(),
}));

const { findUniqueUser } = vi.hoisted(() => ({
    findUniqueUser: vi.fn(),
}));

const { deleteMembership, findFirstMembership, findManyMemberships, updateMembership } = vi.hoisted(() => ({
    deleteMembership: vi.fn(),
    findFirstMembership: vi.fn(),
    findManyMemberships: vi.fn(),
    updateMembership: vi.fn(),
}));

vi.mock('@/lib/core/prisma', () => ({
    prisma: {
        user: {
            findUnique: findUniqueUser,
        },
        teamMembership: {
            delete: deleteMembership,
            findFirst: findFirstMembership,
            findMany: findManyMemberships,
            update: updateMembership,
        },
    },
}));

vi.mock('@/lib/security/identity-config', () => ({
    getIdentityRuntimeConfig: () => ({
        baseUrl: 'http://localhost:3000',
        mcpResourceUri: 'http://localhost:3000/api/mcp',
        isConfigured: true,
    }),
    getAuthSecret: () => 'test-secret',
}));

vi.mock('jose', () => ({
    createRemoteJWKSet,
    jwtVerify,
}));

const { resolveUserId, resolveOrCreateUserId, verifyAuth, __resetAuthCachesForTests } = await import(
    '@/lib/security/auth'
);

type AuthPayload = Parameters<typeof resolveUserId>[0];

function bearerRequest(token = 'token-1'): Request {
    return new Request('http://localhost:3000/api/projects', {
        headers: { Authorization: `Bearer ${token}` },
    });
}

describe('verifyAuth', () => {
    beforeEach(() => {
        __resetAuthCachesForTests();
        createRemoteJWKSet.mockReset();
        jwtVerify.mockReset();
        findUniqueUser.mockReset();
        createRemoteJWKSet.mockReturnValue('jwks');
    });

    it('returns null without an Authorization header', async () => {
        const request = new Request('http://localhost:3000/api/projects');

        expect(await verifyAuth(request)).toBeNull();
        expect(jwtVerify).not.toHaveBeenCalled();
    });

    it('returns null for a non-bearer scheme', async () => {
        const request = new Request('http://localhost:3000/api/projects', {
            headers: { Authorization: 'Basic abc' },
        });

        expect(await verifyAuth(request)).toBeNull();
    });

    it('verifies against the configured issuer and audience', async () => {
        jwtVerify.mockResolvedValue({ payload: { sub: 'user-1' } });
        findUniqueUser.mockResolvedValue({ id: 'user-1' });

        const payload = await verifyAuth(bearerRequest());

        expect(jwtVerify).toHaveBeenCalledWith(
            'token-1',
            'jwks',
            expect.objectContaining({
                issuer: 'http://localhost:3000',
                audience: 'http://localhost:3000',
                algorithms: expect.arrayContaining(['EdDSA']),
            })
        );
        expect(payload).toMatchObject({ sub: 'user-1', userId: 'user-1' });
    });

    it('returns null when verification throws', async () => {
        jwtVerify.mockRejectedValue(new Error('bad signature'));

        expect(await verifyAuth(bearerRequest())).toBeNull();
    });
});

describe('resolveUserId', () => {
    beforeEach(() => {
        __resetAuthCachesForTests();
        findUniqueUser.mockReset();
        deleteMembership.mockReset();
        findFirstMembership.mockReset();
        findManyMemberships.mockReset();
        updateMembership.mockReset();
        findManyMemberships.mockResolvedValue([]);
    });

    it('maps the token subject to the local user id', async () => {
        findUniqueUser.mockResolvedValue({ id: 'user-1', email: 'user@example.com' });

        const userId = await resolveUserId({ sub: 'user-1' } as AuthPayload);

        expect(userId).toBe('user-1');
        expect(findUniqueUser).toHaveBeenCalledWith({
            where: { id: 'user-1' },
            select: { id: true, email: true },
        });
        expect(findManyMemberships).toHaveBeenCalledWith({
            where: { email: 'user@example.com', userId: null },
            select: { id: true, teamId: true },
        });
    });

    it('returns null for a subject with no local user', async () => {
        findUniqueUser.mockResolvedValue(null);

        expect(await resolveUserId({ sub: 'missing' } as AuthPayload)).toBeNull();
        expect(findManyMemberships).not.toHaveBeenCalled();
    });

    it('returns null when the payload has no subject', async () => {
        expect(await resolveUserId({} as AuthPayload)).toBeNull();
        expect(findUniqueUser).not.toHaveBeenCalled();
    });

    it('attaches an invited membership whose email matches', async () => {
        findUniqueUser.mockResolvedValue({ id: 'user-1', email: 'user@example.com' });
        findManyMemberships.mockResolvedValue([{ id: 'membership-1', teamId: 'team-1' }]);
        findFirstMembership.mockResolvedValue(null);
        updateMembership.mockResolvedValue({});

        await resolveUserId({ sub: 'user-1' } as AuthPayload);

        expect(updateMembership).toHaveBeenCalledWith({
            where: { id: 'membership-1' },
            data: { userId: 'user-1' },
        });
    });

    it('drops the pending row when the user already belongs to the team', async () => {
        findUniqueUser.mockResolvedValue({ id: 'user-1', email: 'user@example.com' });
        findManyMemberships.mockResolvedValue([{ id: 'membership-1', teamId: 'team-1' }]);
        findFirstMembership.mockResolvedValue({ id: 'membership-existing' });
        deleteMembership.mockResolvedValue({});

        await resolveUserId({ sub: 'user-1' } as AuthPayload);

        expect(deleteMembership).toHaveBeenCalledWith({ where: { id: 'membership-1' } });
        expect(updateMembership).not.toHaveBeenCalled();
    });

    it('keeps resolveOrCreateUserId aligned with resolveUserId', async () => {
        findUniqueUser.mockResolvedValue({ id: 'user-1', email: 'user@example.com' });

        expect(await resolveOrCreateUserId({ sub: 'user-1' } as AuthPayload)).toBe('user-1');
    });
});
