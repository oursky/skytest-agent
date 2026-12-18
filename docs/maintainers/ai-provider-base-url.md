# Team AI provider base URL

A team stores its AI provider under **Team settings → API Key & Usage**. The provider's `Base URL`
is optional; when it is set, the control plane sends model traffic to that address instead of the
provider default.

## The private-network guard

Every outbound target URL in the app goes through `validateRuntimeRequestUrl`
(`apps/web/src/lib/security/url-security-runtime.ts`). It rejects:

- a protocol other than `http:` or `https:`
- credentials embedded in the URL
- a host on the blocked list (`localhost`, `127.0.0.1`, `0.0.0.0`, `::1`)
- a host ending in `.local`, `.internal`, `.home` or `.lan`
- a host that resolves to a private IPv4 or IPv6 range

The private-range rejection exists because the base URL and the browser target URL are both
attacker-influenced input for anyone who can reach the app. Without it, a signed-in user could
point a run at the cloud metadata endpoint and have the control plane fetch it.

## Exempting an internal gateway

A team whose provider sits on an internal gateway cannot use a private address, so the base URL
save fails with `Private network addresses are not allowed`.

`GREENTEST_ALLOWED_AI_BASE_URL_HOSTS` names the hosts an operator trusts:

```
GREENTEST_ALLOWED_AI_BASE_URL_HOSTS=192.168.0.160:30004
```

| Entry form | Meaning |
| --- | --- |
| `host` | that host on any port |
| `host:port` | that host on that port only |

The match is exact against the base URL host. A parent domain never covers its subdomains, `*` is
not accepted, and the path and query of the base URL are unaffected.

The exemption is deliberately narrow:

- It applies to the AI provider base URL only. Browser test targets keep the full guard, because
  `ALLOW_LOCALHOST_TEST_TARGETS` would otherwise have to be switched on for the whole app.
- It never relaxes the protocol or credential rules.
- The exemption is decided when the base URL is saved. The stored value is what later runs use.

`ALLOW_LOCALHOST_TEST_TARGETS` is the older, wider switch. It lifts the private-network guard for
every caller, including browser test targets, so prefer the allowlist.

## Where the decision lives

| Concern | Location |
| --- | --- |
| Allowlist parsing | `apps/web/src/config/app.ts`, `config.ai.allowedBaseUrlHosts` |
| Host matching | `apps/web/src/lib/security/ai-base-url-policy.ts` |
| Guard | `apps/web/src/lib/security/url-security.ts`, `url-security-runtime.ts` |
| Call site | `apps/web/src/app/api/teams/[id]/ai-key/route.ts` |

## Verifying

```
npm run --workspace @greentest/web test -- src/lib/security/__tests__/ai-base-url-policy.test.ts src/lib/security/__tests__/url-security-runtime.test.ts
```

Restart the control plane after changing the allowlist: the config is read when the process starts.
