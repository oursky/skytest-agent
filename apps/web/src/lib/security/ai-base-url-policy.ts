import { config } from '@/config/app';
import { normalizeIpHostname } from '@/lib/security/url-security';

interface AllowedBaseUrlHost {
    hostname: string;
    port: string | null;
}

/**
 * A team AI provider may live on an internal gateway, which the shared private-network guard
 * rejects because it cannot tell an approved gateway from a metadata endpoint. The allowlist
 * names the exact hosts an operator trusts, so the exemption stays as narrow as the deployment.
 *
 * An entry is either `host` (any port) or `host:port` (that port only). Hostnames match exactly:
 * a parent domain never covers its subdomains, and `*` is not accepted.
 */
function parseAllowedHosts(): AllowedBaseUrlHost[] {
    return config.ai.allowedBaseUrlHosts.map((entry) => {
        const trimmed = entry.trim();
        const separatorIndex = trimmed.lastIndexOf(':');
        const portCandidate = separatorIndex > 0 ? trimmed.slice(separatorIndex + 1) : '';

        if (separatorIndex > 0 && /^\d+$/.test(portCandidate)) {
            return {
                hostname: normalizeIpHostname(trimmed.slice(0, separatorIndex)),
                port: portCandidate,
            };
        }

        return { hostname: normalizeIpHostname(trimmed), port: null };
    });
}

export function isAllowedAiBaseUrlTarget(rawUrl: string): boolean {
    let url: URL;
    try {
        url = new URL(rawUrl);
    } catch {
        return false;
    }

    const hostname = normalizeIpHostname(url.hostname);
    if (!hostname) {
        return false;
    }

    return parseAllowedHosts().some(
        (entry) => entry.hostname === hostname && (entry.port === null || entry.port === url.port)
    );
}
