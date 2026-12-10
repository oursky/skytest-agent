import { oauthProviderOpenIdConfigMetadata } from '@better-auth/oauth-provider';
import { auth } from '@/lib/auth/server';

export const dynamic = 'force-dynamic';

/**
 * OpenID Connect discovery document at the issuer root. OAuth clients start here, so a missing
 * document makes the MCP endpoints undiscoverable even though they are served correctly.
 */
export async function GET(request: Request): Promise<Response> {
    return oauthProviderOpenIdConfigMetadata(auth)(request);
}
