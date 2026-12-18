import { betterAuth } from 'better-auth';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { jwt } from 'better-auth/plugins/jwt';
import { twoFactor } from 'better-auth/plugins/two-factor';
import { oauthProvider } from '@better-auth/oauth-provider';
import { prisma } from '@/lib/core/prisma';
import { MIN_PASSWORD_LENGTH } from '@/lib/auth/password-policy';
import { sendMail } from '@/lib/mail/send';
import { VERIFICATION_EMAIL_SUBJECT, verificationEmailText } from '@/lib/mail/templates';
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
 * GreenTest stores users in its own `User` table, which predates Better Auth and carries the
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
    appName: 'GreenTest',
    baseURL: baseUrl,
    basePath: '/api/auth',
    trustedOrigins: getTrustedOrigins(),
    secret: getAuthSecret(),
    database: prismaAdapter(prisma, { provider: 'postgresql' }),
    emailAndPassword: {
        enabled: true,
        requireEmailVerification: true,
        minPasswordLength: MIN_PASSWORD_LENGTH,
        disableSignUp: !identity.signUpEnabled,
    },
    emailVerification: {
        sendOnSignUp: true,
        autoSignInAfterVerification: false,
        sendVerificationEmail: async ({ user, token }) => {
            // better-auth points the emailed link at its own API route, which redirects to the
            // callback with no explanation. The app owns a verification page instead, so the link
            // is rebuilt against the app root from the token better-auth already signed.
            const url = `${identity.baseUrl}/verify-email?token=${encodeURIComponent(token)}`;
            await sendMail({
                to: user.email,
                subject: VERIFICATION_EMAIL_SUBJECT,
                text: verificationEmailText(url),
            });
        },
    },
    user: USER_MODEL_MAPPING,
    plugins: [
        // Pin iss/aud explicitly. The plugin otherwise derives both from the base URL origin,
        // which would silently diverge from GREENTEST_BASE_URL behind a path prefix.
        jwt({
            jwt: {
                issuer: baseUrl,
                audience: baseUrl,
            },
        }),
        twoFactor({
            issuer: 'GreenTest',
            skipVerificationOnEnable: false,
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
                    name: 'GreenTest MCP',
                    allowedScopes: MCP_RESOURCE_SCOPES,
                },
            ],
        }),
    ],
});

export type GreenTestAuth = typeof auth;
