import { oauthProviderAuthServerMetadata } from '@better-auth/oauth-provider';
import { auth } from '@/lib/auth/server';

export const dynamic = 'force-dynamic';

/**
 * RFC 8414 authorization-server metadata. The provider registers this endpoint server-only, so a
 * project with a base path has to publish it at the issuer root itself.
 */
export async function GET(request: Request): Promise<Response> {
    return oauthProviderAuthServerMetadata(auth)(request);
}
