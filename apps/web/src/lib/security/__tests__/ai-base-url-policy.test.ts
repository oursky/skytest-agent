import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const { isAllowedAiBaseUrlTarget } = await import('@/lib/security/ai-base-url-policy');
const { config } = await import('@/config/app');
const aiConfig = config.ai as { allowedBaseUrlHosts: string[] };
const defaultAllowedHosts = aiConfig.allowedBaseUrlHosts;

describe('isAllowedAiBaseUrlTarget', () => {
    beforeEach(() => {
        aiConfig.allowedBaseUrlHosts = ['192.168.0.160:30004', 'llm-gateway.internal'];
    });

    afterEach(() => {
        aiConfig.allowedBaseUrlHosts = defaultAllowedHosts;
    });

    it('allows a host and port that match an allowlist entry exactly', () => {
        expect(isAllowedAiBaseUrlTarget('http://192.168.0.160:30004/v1')).toBe(true);
    });

    it('allows a hostname entry on any port', () => {
        expect(isAllowedAiBaseUrlTarget('http://llm-gateway.internal:8080/v1')).toBe(true);
        expect(isAllowedAiBaseUrlTarget('http://llm-gateway.internal/v1')).toBe(true);
    });

    it('rejects the same host on a port the allowlist does not name', () => {
        expect(isAllowedAiBaseUrlTarget('http://192.168.0.160:30005/v1')).toBe(false);
        expect(isAllowedAiBaseUrlTarget('http://192.168.0.160/v1')).toBe(false);
    });

    it('rejects a host that is not on the allowlist', () => {
        expect(isAllowedAiBaseUrlTarget('http://192.168.0.161:30004/v1')).toBe(false);
        expect(isAllowedAiBaseUrlTarget('http://169.254.169.254/latest/meta-data')).toBe(false);
    });

    it('does not let a parent domain cover its subdomains', () => {
        aiConfig.allowedBaseUrlHosts = ['llm-gateway.internal'];

        expect(isAllowedAiBaseUrlTarget('http://llm-gateway.internal/v1')).toBe(true);
        expect(isAllowedAiBaseUrlTarget('http://evil.llm-gateway.internal/v1')).toBe(false);
    });

    it('rejects malformed URLs', () => {
        expect(isAllowedAiBaseUrlTarget('not a url')).toBe(false);
        expect(isAllowedAiBaseUrlTarget('')).toBe(false);
    });

    it('allows nothing when the allowlist is empty', () => {
        aiConfig.allowedBaseUrlHosts = [];

        expect(isAllowedAiBaseUrlTarget('http://192.168.0.160:30004/v1')).toBe(false);
    });
});
