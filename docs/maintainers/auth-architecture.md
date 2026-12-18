# Authentication architecture

GreenTest authenticates with **Better Auth**, embedded in the Next.js process. There is no identity
service to run: Better Auth owns the `Session`, `Account`, `Verification`, `Jwks` and `oauth*`
tables in the same PostgreSQL database as the rest of the app.

## Source of truth

- Auth server configuration: `apps/web/src/lib/auth/server.ts`
- Browser client: `apps/web/src/lib/auth/client.ts`
- Provider route: `apps/web/src/app/api/auth/[...all]/route.ts`
- Runtime configuration: `apps/web/src/lib/security/identity-config.ts`
- The verification seam: `apps/web/src/lib/security/auth.ts`
- Discovery documents: `apps/web/src/app/.well-known/openid-configuration/route.ts` and `apps/web/src/app/.well-known/oauth-authorization-server/route.ts`
- MCP token verification: `apps/web/src/lib/mcp/oauth-auth.ts`
- MCP scope policy: `apps/web/src/lib/mcp/scope-policy.ts`
- Route allowlist contract: `apps/web/scripts/security/auth-route-allowlist.md`

## The single seam

`verifyAuth()` is the only place a user bearer token is validated. Every route guard
(`guardTeamRouteRequest`, `guardProjectRouteRequest`, `guardTestCaseRouteRequest`,
`guardTestRunRouteRequest`, `guardAuthenticatedUser`, `guardAuthenticatedOrCreateUser`) calls it, so
route handlers never touch token verification directly. Keep that property: the route coverage
checker greps for the literal `verifyAuth(`.

## The two verification paths

Both read one JWKS endpoint, `<GREENTEST_BASE_URL>/api/auth/jwks`, and differ only in the audience
they accept.

| Path | Caller | Required claims |
| --- | --- | --- |
| Web API | browser | `iss` and `aud` both equal `GREENTEST_BASE_URL` |
| MCP | AI agent over OAuth | `aud` equals `MCP_RESOURCE_URI`, plus `scope` and `client_id` |

A session JWT carries `aud = GREENTEST_BASE_URL`, so it can never be replayed as an MCP access token,
and an MCP token lacks that audience, so it cannot call the web API. This is why the JWT plugin's
`/token` route stays enabled for the browser while the OAuth provider issues the MCP tokens.

The signing algorithm is **EdDSA (Ed25519)** by default. Any verifier must allow it.

## Discovery

The provider registers its discovery endpoints as server-only, so they are not reachable through
the catch-all handler. Because this app mounts auth under `/api/auth`, the RFC 8414 and OpenID
Connect documents have to be published at the issuer root explicitly, which the two routes above
do by calling `oauthProviderAuthServerMetadata()` and `oauthProviderOpenIdConfigMetadata()`.

If discovery returns 404, every OAuth client fails before it starts, and the MCP endpoint answers
`500 server_error` instead of an `invalid_token` challenge. Check those two URLs first.

## Mapping users

Better Auth's `user` model is mapped onto the existing `User` table with `user.modelName = "User"`
and explicit field names. That keeps every existing relation (`Project.createdByUserId`,
`TeamMembership`, `UsageRecord`, `RunnerToken`, `Schedule`) on `User.id` instead of adding a second
identity table. The token subject is the `User.id`, so there is no separate external-id column.

## Adding a user

A person signs up at `/sign-in`. Better Auth creates the `User` row; the welcome page creates their
first team. There is no seeded account and no admin-created credential, because a pre-created user
row without a password would block that email from signing up.

Inviting a colleague by email still works. `TeamMembership` rows can be created with an email and a
null `userId`; the first authenticated request from a user whose email matches attaches the
membership (`linkPendingMemberships` in `auth.ts`). That email is trusted as stored by the
authentication provider and is not independently verified.

## Internal deployment

`CONTROL_PLANE_HOST` defaults to `127.0.0.1`. For colleagues to reach the app, set it to `0.0.0.0`
or a LAN IP **and** set `GREENTEST_BASE_URL` to that same URL. A mismatch makes the trusted-origin
check and the OAuth callback fail.

Before exposing this app to the internet, add a password reset flow. Email verification and TOTP
two-factor now exist; see `auth-hardening.md` for how they are bounded. A deployment that reaches
the internet still wants a TLS terminator in front of it, and the local Postgres and MinIO
credentials are not a substitute for network isolation.

## Verifying

Three runnable checks cover this area. All need the app running (`npm run dev`).

| Command | Covers |
| --- | --- |
| `npm run smoke:auth` | HTTP surface: unauthenticated rejection, two independent registrations, token claims, account isolation, the audience split, discovery, invite-by-email linking |
| `npm run smoke:ui` | Browser surface: landing redirect, sign-up form, first team, header identity, account settings, sign-out, protected-page redirect, sign-in again, MCP page, consent placeholder. Fails on any console error. |
| `npm run smoke:catalogue` | Authoring surface, not auth: create a project, add a project variable, load the sample steps into a test case, save it as a draft, and confirm the project lists it. Fails on any console error. |

`smoke:auth` marks the accounts it registers as verified from inside the process, because
sign-up no longer creates a session. It therefore needs `DATABASE_URL`, which it reads from the
repository root `.env.local`.

`smoke:ui` and `smoke:catalogue` need a Chromium build (`npx playwright install chromium`) and write screenshots to
`docs/maintainers/ui-smoke-screenshots/`, next to this file. Those images are working evidence for a
review: the repository ignores `*.png`, so they are not tracked, and a review regenerates them by
running the command.

Read the screenshots when reviewing a change here. The HTTP smoke passing does not prove a page
renders, and this file was written after an unreviewed sign-in form shipped with two defects that
only a browser walk exposed.

## Deferred: MCP client onboarding

The OAuth provider, its resource registration and the RFC 9728 metadata route are wired, so token
verification is in place. What is not built is client onboarding: `/consent` states the feature is
not enabled, and there is no client-linking tooling yet. Finishing it means recording consent,
linking a client to the `MCP_RESOURCE_URI` resource, and verifying the flow with a real MCP client.
