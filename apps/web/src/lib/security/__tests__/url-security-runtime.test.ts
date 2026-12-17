import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    lookup: vi.fn(),
}));

vi.mock('node:dns/promises', () => ({
    lookup: mocks.lookup,
}));

const { validateRuntimeRequestUrl } = await import('@/lib/security/url-security-runtime');
const { config } = await import('@/config/app');
const securityConfig = config.test.security as {
    dnsLookupRetryAttempts: number;
    dnsLookupRetryDelayMs: number;
};
const defaultDnsLookupRetryAttempts = securityConfig.dnsLookupRetryAttempts;
const defaultDnsLookupRetryDelayMs = securityConfig.dnsLookupRetryDelayMs;

describe('validateRuntimeRequestUrl', () => {
    beforeEach(() => {
        mocks.lookup.mockReset();
        securityConfig.dnsLookupRetryAttempts = 3;
        securityConfig.dnsLookupRetryDelayMs = 0;
    });

    afterEach(() => {
        securityConfig.dnsLookupRetryAttempts = defaultDnsLookupRetryAttempts;
        securityConfig.dnsLookupRetryDelayMs = defaultDnsLookupRetryDelayMs;
    });

    it('returns DNS resolution failure code when all lookup attempts fail', async () => {
        mocks.lookup.mockRejectedValue(new Error('lookup failed'));

        const result = await validateRuntimeRequestUrl('https://failure.example.com/path');

        expect(result).toEqual({ valid: false, error: 'DNS lookup failed', code: 'DNS_RESOLUTION_FAILED' });
        expect(mocks.lookup).toHaveBeenCalledTimes(3);
    });

    it('retries lookup failures and succeeds when a later attempt resolves', async () => {
        mocks.lookup
            .mockRejectedValueOnce(new Error('lookup failed'))
            .mockResolvedValueOnce([{ address: '93.184.216.34', family: 4 }]);

        const result = await validateRuntimeRequestUrl('https://retry.example.com/path');

        expect(result).toEqual({ valid: true });
        expect(mocks.lookup).toHaveBeenCalledTimes(2);
    });

    it('reuses cached valid DNS result for repeated host validation', async () => {
        mocks.lookup.mockResolvedValueOnce([{ address: '93.184.216.34', family: 4 }]);

        const first = await validateRuntimeRequestUrl('https://example.org/a');
        const second = await validateRuntimeRequestUrl('https://example.org/b');

        expect(first).toEqual({ valid: true });
        expect(second).toEqual({ valid: true });
        expect(mocks.lookup).toHaveBeenCalledTimes(1);
    });

    it('allows hosts to rotate across public addresses after pinning', async () => {
        vi.useFakeTimers();
        try {
            mocks.lookup
                .mockResolvedValueOnce([{ address: '93.184.216.34', family: 4 }])
                .mockResolvedValueOnce([{ address: '93.184.216.35', family: 4 }])
                .mockResolvedValueOnce([{ address: '93.184.216.34', family: 4 }]);

            const first = await validateRuntimeRequestUrl('https://rebind.example.com/a');
            vi.advanceTimersByTime(6000);
            const second = await validateRuntimeRequestUrl('https://rebind.example.com/b');
            vi.advanceTimersByTime(6000);
            const third = await validateRuntimeRequestUrl('https://rebind.example.com/c');

            expect(first).toEqual({ valid: true });
            expect(second).toEqual({ valid: true });
            expect(third).toEqual({ valid: true });
            expect(mocks.lookup).toHaveBeenCalledTimes(3);
        } finally {
            vi.useRealTimers();
        }
    });

    it('rejects a private address by default and allows it when the caller exempts it', async () => {
        const blocked = await validateRuntimeRequestUrl('http://192.168.0.160:30004/v1');
        const allowed = await validateRuntimeRequestUrl('http://192.168.0.160:30004/v1', {
            allowPrivateNetwork: true,
        });

        expect(blocked.valid).toBe(false);
        expect(blocked.error).toBe('Private network addresses are not allowed');
        expect(allowed).toEqual({ valid: true });
    });

    it('keeps the private-network rejection out of the exempted cache entry', async () => {
        mocks.lookup.mockResolvedValue([{ address: '192.168.0.160', family: 4 }]);

        const blocked = await validateRuntimeRequestUrl('http://gateway.example.com/v1');
        const allowed = await validateRuntimeRequestUrl('http://gateway.example.com/v1', {
            allowPrivateNetwork: true,
        });

        expect(blocked.valid).toBe(false);
        expect(blocked.code).toBe('PRIVATE_NETWORK_BLOCKED');
        expect(allowed).toEqual({ valid: true });
    });

    it('still rejects an unsupported protocol when the caller exempts private networks', async () => {
        const result = await validateRuntimeRequestUrl('file:///etc/passwd', {
            allowPrivateNetwork: true,
        });

        expect(result.valid).toBe(false);
        expect(result.error).toBe('Only http and https URLs are allowed');
    });
});
