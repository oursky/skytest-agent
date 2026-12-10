import { betterAuth } from 'better-auth';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { jwt } from 'better-auth/plugins/jwt';
import { oauthProvider } from '@better-auth/oauth-provider';
import { prisma } from '@/lib/core/prisma';
import { MCP_SUPPORTED_SCOPES } from '@/lib/mcp/scope-policy';
import {
    getAuthSecret,
    getBaseUrlOrDefault,
    getIdentityRuntimeConfig,
    getTrustedOrigins,
} from '@/lib/security/identity-config';

const identity = getIdentityRuntimeConfig();
const baseUrl = getBaseUrlOrDefault();

const MCP_RESOURCE_SCOPES: string[] = [...MCP_SUPPORTED_SCOPES];

/**
 * SkyTest stores users in its own `User` table, which predates Better Auth and carries the
 * project, run and usage relations. Mapping the library's `user` model onto it keeps every
 * existing relation on `User.id` instead of introducing a second identity table.
 */
const USER_MODEL_MAPPING = {
    modelName: 'User',
    fields: {
        name: 'name',
        email: 'email',
        emailVerified: 'emailVerified',
        image: 'image',
        createdAt: 'createdAt',
        updatedAt: 'updatedAt',
    },
} as const;

export const auth = betterAuth({
    appName: 'SkyTest',
    baseURL: baseUrl,
    basePath: '/api/auth',
    trustedOrigins: getTrustedOrigins(),
    secret: getAuthSecret(),
    database: prismaAdapter(prisma, { provider: 'postgresql' }),
    emailAndPassword: {
        enabled: true,
    },
    user: USER_MODEL_MAPPING,
    plugins: [
        // Pin iss/aud explicitly. The plugin otherwise derives both from the base URL origin,
        // which would silently diverge from SKYTEST_BASE_URL behind a path prefix.
        jwt({
            jwt: {
                issuer: baseUrl,
                audience: baseUrl,
            },
        }),
        oauthProvider({
            loginPage: '/sign-in',
            consentPage: '/consent',
            // Without this the provider only advertises the OIDC defaults, and a client asking for
            // a tool scope is rejected before it ever reaches the resource.
            scopes: ['openid', 'offline_access', ...MCP_RESOURCE_SCOPES],
            resources: [
                {
                    identifier: identity.mcpResourceUri,
                    name: 'SkyTest MCP',
                    allowedScopes: MCP_RESOURCE_SCOPES,
                },
            ],
        }),
    ],
});

export type SkyTestAuth = typeof auth;
