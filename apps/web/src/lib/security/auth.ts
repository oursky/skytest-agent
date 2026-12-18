import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';
import { prisma } from '@/lib/core/prisma';
import { createLogger } from '@/lib/core/logger';
import { getIdentityRuntimeConfig } from '@/lib/security/identity-config';

const logger = createLogger('auth');

// Better Auth signs its JWTs with EdDSA (Ed25519) by default, so it has to be in the list.
const SUPPORTED_ALGORITHMS = ['EdDSA', 'RS256', 'RS384', 'RS512', 'ES256', 'ES384', 'ES512', 'PS256'];

const jwksCache = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

export type AuthPayload = JWTPayload & { userId?: string };

function getJwks(baseUrl: string) {
    const cached = jwksCache.get(baseUrl);
    if (cached) {
        return cached;
    }

    const jwks = createRemoteJWKSet(new URL(`${baseUrl}/api/auth/jwks`));
    jwksCache.set(baseUrl, jwks);
    return jwks;
}

export function __resetAuthCachesForTests(): void {
    jwksCache.clear();
}

function isUniqueConstraintError(error: unknown): error is { code: string } {
    return typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002';
}

/**
 * A team member can be invited by email before they have ever signed in. Better Auth owns user
 * creation, so the first request after sign-in is the point where a pending row can be attached.
 */
async function linkPendingMemberships(userId: string, email: string): Promise<void> {
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) {
        return;
    }

    const pendingMemberships = await prisma.teamMembership.findMany({
        where: {
            email: normalizedEmail,
            userId: null,
        },
        select: {
            id: true,
            teamId: true,
        },
    });

    for (const membership of pendingMemberships) {
        const existingMembership = await prisma.teamMembership.findFirst({
            where: {
                teamId: membership.teamId,
                userId,
            },
            select: { id: true },
        });

        if (existingMembership) {
            await prisma.teamMembership.delete({ where: { id: membership.id } });
            continue;
        }

        try {
            await prisma.teamMembership.update({
                where: { id: membership.id },
                data: { userId },
            });
        } catch (error) {
            if (!isUniqueConstraintError(error)) {
                throw error;
            }
        }
    }
}

export async function verifyAuth(request: Request): Promise<AuthPayload | null> {
    const authHeader = request.headers.get('Authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        logger.debug('verifyAuth: no token found');
        return null;
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
        return null;
    }

    const identity = getIdentityRuntimeConfig();
    if (!identity.baseUrl) {
        logger.error('verifyAuth: GREENTEST_BASE_URL is not configured');
        return null;
    }

    try {
        const { payload } = await jwtVerify(token, getJwks(identity.baseUrl), {
            issuer: identity.baseUrl,
            audience: identity.baseUrl,
            algorithms: SUPPORTED_ALGORITHMS,
        });

        const authId = typeof payload.sub === 'string' ? payload.sub : undefined;
        if (!authId) {
            return payload;
        }

        try {
            const user = await prisma.user.findUnique({
                where: { id: authId },
                select: { id: true },
            });

            if (user) {
                return { ...payload, userId: user.id } as AuthPayload;
            }
        } catch (error) {
            logger.warn('verifyAuth: failed to map token subject to userId', error);
        }

        return payload;
    } catch (error) {
        logger.error('verifyAuth: token verification failed', error);
        return null;
    }
}

export async function resolveUserId(authPayload: AuthPayload): Promise<string | null> {
    const authId = typeof authPayload.sub === 'string' ? authPayload.sub : null;
    if (!authId) {
        return null;
    }

    const user = await prisma.user.findUnique({
        where: { id: authId },
        select: { id: true, email: true },
    });

    if (!user) {
        return null;
    }

    if (user.email) {
        await linkPendingMemberships(user.id, user.email);
    }

    return user.id;
}

export async function resolveOrCreateUserId(authPayload: AuthPayload): Promise<string | null> {
    return resolveUserId(authPayload);
}
