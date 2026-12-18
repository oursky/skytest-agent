# MCP Server Tooling Notes

This document defines GreenTest MCP tool behavior for maintainers.

## Source of Truth

- MCP tool registration: `apps/web/src/lib/mcp/server-registry.ts`
- MCP tool handlers: `apps/web/src/lib/mcp/server-tools.ts`
- MCP test case mutation tools: `apps/web/src/lib/mcp/test-case-mutation-tools.ts`
- MCP schemas: `apps/web/src/lib/mcp/server-schemas.ts`
- MCP auth helpers: `apps/web/src/lib/mcp/server-auth.ts`
- MCP OAuth token validation: `apps/web/src/lib/mcp/oauth-auth.ts`
- MCP resource URI contract: `apps/web/src/lib/mcp/oauth-resource.ts`
- MCP scope policy: `apps/web/src/lib/mcp/scope-policy.ts`
- MCP challenge responses: `apps/web/src/lib/mcp/oauth-challenge.ts`
- MCP response/telemetry: `apps/web/src/lib/mcp/server-response.ts`
- MCP server factory: `apps/web/src/lib/mcp/server.ts`
- HTTP transport endpoint: `apps/web/src/app/api/mcp/route.ts`
- Protected resource metadata: `apps/web/src/app/.well-known/oauth-protected-resource/`

## Transport Authentication

### Why the transport is authenticated

The tools act on real user data, not public data. They read and write test cases and project
configs, they start and stop runs, and `delete_test_case` removes a case outright. Project configs
are user data, and passphrases are commonly stored in them.

`POST /api/mcp` is an ordinary HTTP route on a shared control plane. Without authentication any
process that can reach the port could read every test case on the box, delete them, or cancel
running work. The endpoint therefore refuses everyone without a token rather than defaulting to
open.

Authentication alone is not enough, and the design separates four things:

| Concern | Enforced by |
| --- | --- |
| Who is calling | token `sub`, which must resolve to an existing `User.id` |
| Which data they may touch | team and project membership, checked per tool |
| What actions they may take | `read:tools` / `write:tools` / `execute:tools` scopes |
| Where the token may be used | an `aud` matching `MCP_RESOURCE_URI` (RFC 8707) |

The audience rule is what keeps a browser session out of MCP: the web UI's own JWT carries the
base URL as `aud`, so it is refused here even though the same keys signed it. A session cookie is
not accepted either, because the verifier reads only `Authorization: Bearer`.

Scopes narrow access but never widen it. A tool still checks membership, so an `execute:tools`
grant does not reach another team's project.

A deployment that does not need this can drop the layer by not exposing `/api/mcp` at all. What
the layer buys is one shared endpoint that safely serves several teams.

MCP authenticates with OAuth 2.1 access tokens.

- Requests must send `Authorization: Bearer <access token>`. The token must be a JWT issued by the
  configured authorization server for this resource.
- `MCP_RESOURCE_URI` is the canonical resource identifier. It must be an absolute https URL with no
  query or fragment (loopback http is allowed in development only). Register the same value as the
  API resource in the authorization server. Metadata and challenges are built from this
  configuration, never from a request `Host` header.
- The authorization server is the embedded Better Auth instance. Its issuer is
  `GREENTEST_BASE_URL` and its keys are published at `/api/auth/jwks`.
- Validation requires a matching issuer, an audience matching `MCP_RESOURCE_URI`, a supported
  signing algorithm, and `exp`, `sub`, and `client_id` claims. The default signing algorithm is
  EdDSA, so it must stay in the verifier's allowlist. `azp` is accepted when `client_id` is
  absent. Audience comparison ignores a
  trailing slash, because an authorization server may return the resource identifier in either
  form.
- The token subject is the `User.id` and must already exist. MCP never creates
  users or links them by email; an unknown subject is denied with onboarding guidance.
- `authInfo.extra.greentestUserId` carries the internal user id. `authInfo.clientId` is the OAuth
  client, not the user. Never treat `clientId` as a user id.
- Scope grants never widen access. Team and project membership is still enforced per query.

### Scope policy

`scope-policy.ts` is the single source of truth and covers every registered tool; a tool missing
from it fails closed.

| Requirement | Tools |
|-------------|-------|
| `read:tools` | Baseline for every authenticated request, and all list/get tools |
| `+ write:tools` | `create_test_case`, `update_test_case`, `delete_test_case`, `manage_project_configs` |
| `+ execute:tools` | `run_test_case`, `run_test_group`, `stop_all_runs`, `stop_all_queues` |

`update_test_case` with `activeRunResolution: cancel_and_save` additionally requires
`execute:tools`, because saving that way cancels active runs.

Scopes are checked at the transport level before dispatch so a missing scope returns a real HTTP
403 `insufficient_scope` challenge. Returning it from a tool handler would be wrapped into a
`200` tool result, which clients cannot act on. Registration-time enforcement in `server.ts`
repeats the check as defence in depth.

### Supported methods

`POST` carries JSON-RPC. `DELETE` is passed to the transport. `GET` is authenticated and then
answered `405` with `Allow: POST, DELETE`: the transport is stateless with `enableJsonResponse`, so
the standalone SSE stream can never carry anything, and closing the per-request server would end
that stream before the response was returned. MCP permits a resource that does not offer the
stream to answer `405`.

### Discovery and challenges

- RFC 9728 metadata is published at `/.well-known/oauth-protected-resource/api/mcp` and, for client
  interoperability, at `/.well-known/oauth-protected-resource`. Both are public.
- `401` responses carry `WWW-Authenticate: Bearer resource_metadata="..."`, adding
  `error="invalid_token"` when a token was supplied but rejected.
- Configuration and discovery failures return `500` with no challenge, so infrastructure problems
  are not mistaken for credential problems.
- Challenge text is drawn from a fixed set of descriptions. Never put a `jose` error message in a
  response: `jose` validates `crit` before the signature and interpolates unverified header content
  into its messages, so that text is attacker-controlled and can contain CRLF. Reasons belong in
  the log.

## Client Onboarding

A client needs four things: an OAuth client, a link to the MCP resource, the user's consent, and a
token. The first and third exist; the second has no HTTP route and the fourth has no UI.

**1. Create the client.** `POST /api/auth/oauth2/create-client` with the user's session cookie. The
body is RFC 7591, so the field names are snake_case (`redirect_uris`, `client_name`,
`grant_types`), not the camelCase the rest of the API uses. A redirect URI on a loopback host
requires `application_type: "native"`; a `web` client is refused even for `http://127.0.0.1`,
because the plugin only allows loopback http for native clients.

**2. Link the client to the resource.** Required: without a row in `OauthClientResource` the
authorize step fails with `invalid_target` and "client ... is not linked to resource(s) ...". The
row's `resourceId` holds the resource **identifier** (the URI), not the resource row's `id`. The
plugin's route for this is `POST /admin/oauth2/resources/:identifier/clients/:client_id`, and it
carries `metadata: { SERVER_ONLY: true }`, so it is not on the HTTP router. Linking currently has
to happen in-process, through `auth.api` or Prisma.

**3. Consent.** The authorize step redirects to `/consent` with the original request in the query
string and a signature. The page has to show the client and the requested scopes and then call
`POST /api/auth/oauth2/consent` with `{ accept: true, oauth_query: <the query string> }`, then
follow the `url` the response returns.

**4. Token.** `POST /api/auth/oauth2/token` with the authorization code, the client credentials,
the PKCE verifier, and the `resource` parameter. The resulting access token carries the resource
identifier in `aud`, the granted scopes in `scope`, and the user id in `sub`.

MCP clients must send `Accept: application/json, text/event-stream`; the transport answers `406`
otherwise. That check happens after authentication, so a `406` means the token was accepted.

### URL scheme requirement

`GREENTEST_BASE_URL` and `MCP_RESOURCE_URI` must both be `https`, or plain `http` on a loopback host
in development. A plain-http address on a LAN host fails this check, and every MCP endpoint then
answers `500` with "MCP authentication is unavailable", including the protected resource metadata.
Deployments that serve MCP over plain http on an internal network need a TLS terminator in front,
because there is no override for this rule.

### Deferred

The round trip works: client creation, resource link, consent, token exchange, then MCP
`initialize` and `tools/list` answering `200`. Two steps are reachable only out of band, and both
are deferred rather than half-built.

- **Linking a client to the resource** has no HTTP route, because the plugin's admin route carries
  `SERVER_ONLY`. Provisioning needs a decision between enabling dynamic client registration
  (`allowDynamicClientRegistration`, which then authorises a logged-in user), adding a server-side
  admin action, or linking the client when it is created.
- **Consent** has no page. `/consent` states that the flow is not enabled instead of rendering a
  control that could not finish. A real page has to show the client and the requested scopes and
  call the consent endpoint described above.

Until both exist, only an operator running those steps by hand can onboard a client.

## Run Session Model

A run is one **member** of a **run session**, not a standalone unit:

- A test case can declare login-flow prefixes (browser targets with a `loginFlowId`). `run_test_case` creates a SINGLE run session whose members are each login-flow prefix (`kind = LOGIN_FLOW`) followed by the test itself (`kind = TEST`). The returned `runId` is the test member.
- A test group runs as a GROUP session: one member per configured login flow, then each group test case in order.
- A member that never runs (an earlier member failed, a login flow failed, the run was stopped) settles `CANCELLED` with a reason — there is no `SKIPPED` status.

So a single member reaching `PASS` does **not** mean the whole session finished. Read the rolled-up session status via `get_run_session` (or the `session` field on `get_test_run`) to know whether everything settled.

### Retry attempts

A test group can be configured to retry failed cases (`TestGroup.retryPolicy`: `NONE`, `FAILED_ONCE`, `FAILED_TWICE`, `WHOLE_GROUP_ONCE`). Retries run as extra passes **after** the whole group finishes, and each attempt is its own `TestRun` row, so:

- `get_run_session` returns **one member entry per case**, always its latest attempt, with superseded ones under `previousAttempts`. `get_test_run` reports a single run's own `attempt` (1 = original run).
- **Judge completion by the session `status`, never by the members.** Between retry rounds every member is terminal while the session is not, so "all members settled" does not mean the group finished.
- The session stays non-terminal between rounds (`retryPending = true`), so a `FAIL` or `CANCELLED` you read mid-retry is not final. Wait for a terminal `status`.
- Retries only start if something did not pass. A fully green group never retries, whatever its policy; `WHOLE_GROUP_ONCE` then re-runs every case, passing ones included.
- The retry budget is per case and counts only attempts that reached `PASS`/`FAIL`; a `CANCELLED` attempt never ran and spends nothing.
- **A case you stop is not retried.** `stop_all_runs`, `stop_all_queues` and the cancel that `update_test_case` performs all record a user-initiated cancellation reason, and retry planning treats those as resolved. A case the group itself skipped behind a failure (`EARLIER_CASE_FAILED`, `LOGIN_FLOW_FAILED`) still gets its retries.

### Stopping is always session-wide

Every stop path — the UI stop button, the single-run HTTP cancel, `stop_all_runs`, `stop_all_queues`, and `update_test_case` with `cancel_and_save` — stops the **whole run session** a run belongs to, never just that row.

A session cannot be partially stopped. Its driver decides what runs next, and cancelling one row neither aborts that driver nor releases the retry hold, so a group would carry on and a retry policy would re-create exactly what was cancelled. Standalone runs (no `runSessionId`) are still cancelled individually.

The consequence to expect: stopping one queued member of a group also stops that group's running member. Because that is not obvious from the request, `stop_all_runs` and `stop_all_queues` **refuse until the caller confirms**: when any matched run belongs to a session they return

```
error   Some of these runs belong to run sessions... Test groups affected: <names>.
details { code: 'SESSION_STOP_CONFIRMATION_REQUIRED',
          sessions: [{ sessionId, kind, testGroupId, testGroupName, requestedRunIds, activeMembers }],
          options: ['stop_sessions', 'only_standalone'] }
```

and cancel nothing. Re-call with `activeSessionResolution`:

- `stop_sessions` — stop those sessions too, ending the test groups. Extra members are counted in `sessionMembersAlsoCancelled`.
- `only_standalone` — leave the sessions running; stop only runs with no session. The untouched sessions come back in `sessionsLeftRunning`.

A stop also finds **live sessions that currently have no active member**. A group awaiting a retry round is exactly that shape — every attempt so far is terminal and only `retryPending` keeps it going — so searching for active runs alone reported "nothing to stop" while the group was about to start another round.

Runs outside a session need no confirmation, so stopping ad-hoc runs stays a single call. This mirrors `update_test_case`'s `ACTIVE_RUN_CONFIRMATION_REQUIRED`, so an agent meets one confirmation pattern rather than two. `update_test_case` itself does not re-confirm — choosing `cancel_and_save` is already the answer.

### Test case kind

`TestCase.kind` is `TEST` or `LOGIN_FLOW`. A `LOGIN_FLOW` case is a reusable login flow; other cases reuse it by setting `loginFlowId` on a browser target. A grouped case's kind cannot be flipped while it is referenced by a test group (the test-case update route rejects it).

## Tool Contracts

### list_projects

- Lists all projects owned by the authenticated user.
- No input parameters.
- Returns: `id`, `name`, `testCaseCount`, `updatedAt` per project.

### get_project

- Input: `{ projectId }`
- Returns project details and project-level configs (sorted, masked values redacted).

### list_test_cases

- Input: `{ projectId, status?, limit? }`
- Returns test cases matching the filter (default limit 50, max 100).
- Fields returned: `id`, `displayId`, `status`, `kind`, `name`, `source`, `updatedAt`.

### get_test_case

- Input: `{ testCaseId }`
- Returns full test case: parsed steps, sorted configs (masked values redacted), and last 5 runs.

### create_test_case

- Input: `{ projectId, testCase }`
- Creates exactly one test case per call.
- Optional `testCase.kind` (`TEST` | `LOGIN_FLOW`, default `TEST`). Use `LOGIN_FLOW` to author a reusable login flow; other cases reference it by setting `loginFlowId` on a browser target in `browserConfig`/`browserTargets`.
- `update_test_case` does not change `kind` (kind is fixed at creation; this also prevents flipping a grouped case's kind out from under its group wiring).
- Accepted config types: `URL`, `VARIABLE`, `RANDOM_STRING`, `APP_ID`.
- `RANDOM_STRING` configs require one of: `TIMESTAMP_DATETIME`, `TIMESTAMP_UNIX`, `UUID`. Invalid values are skipped with a warning.
- `FILE` variables are rejected with a warning (MCP cannot upload file content).
- If a test-case variable matches an existing project-level config (same type and value), it is skipped with a warning naming the matching project variable.
- Android device names are resolved against runner-synced team inventory. If no match is found, the test case is still created but the response includes a warning so the caller can confirm with the user.
- Android targets may include optional `runnerId` for runner-scoped device targeting.
- Browser targets may include optional `loginFlowId`, `reuseGroupSession`, and `webauthnVirtualAuthenticator`. `webauthnVirtualAuthenticator` installs a virtual WebAuthn authenticator; passkey (WebAuthn) steps cannot complete in headless runs without it. `reuseGroupSession` only takes effect on a target that also has a `loginFlowId`.

### update_test_case

- Scope: one test case ID per call.
- Allowed mutable fields: `name`, `url`, `prompt`, `steps`, `browserConfig`, `configs`, `variables`, `removeConfigNames`, `removeVariableNames`.
- `RANDOM_STRING` config upserts require one of: `TIMESTAMP_DATETIME`, `TIMESTAMP_UNIX`, `UUID`. Invalid values are skipped with a warning.
- One or more mutable fields may be provided in each call.
- If active runs exist (`QUEUED`, `PREPARING`, `RUNNING`), caller must choose:
  - `cancel_and_save` — stops the run sessions those runs belong to, so a grouped case does not keep being run (or retried) against the edit being saved. Extra members stopped are reported in `sessionMembersAlsoCancelled`.
  - `do_not_save`

### delete_test_case

- Input: `{ testCaseId }`
- Deletes the test case and all related data (runs, files, configs) via Prisma cascade.
- Performs best-effort storage cleanup for uploaded test case files and `FILE` config objects. The response includes `deletedObjectCount` and `failedObjectKeys`.

### stop_all_runs

- Selects all active test runs (`QUEUED`, `PREPARING`, `RUNNING`) for the authenticated user, then stops each one's run session as a unit.
- `projectId` is required and limits cancellation to one owned project.
- A run that belongs to a run session is stopped through the session, so its driver stops too and every member settles together. Stopped cases are not retried — see [Retry attempts](#retry-attempts) and [Stopping is always session-wide](#stopping-is-always-session-wide).
- Returns:
  - requested active run count
  - successful cancellation count
  - skipped cancellation count/details (runs that are no longer active at write time)
  - failure count/details
  - status summary before cancellation

### stop_all_queues

- Selects only queued test runs (`QUEUED`) for the authenticated user, then stops each one's run session as a unit — so a queued group member also stops its group, including any member currently running. See [Stopping is always session-wide](#stopping-is-always-session-wide).
- `projectId` is required and limits cancellation to one owned project.
- Returns:
  - requested queued run count
  - successful cancellation count
  - skipped cancellation count/details (runs that are no longer active at write time)
  - failure count/details
  - status summary before cancellation

### get_test_run

- Input: `{ runId }`
- Includes the run's own `attempt` (1 = original run, 2+ = a retry of that case within its session).
- Returns: `id`, `status`, `error`, `cancellationReasonCode`, `startedAt`, `completedAt`, `createdAt`, `kind`, `runSessionId`, `sessionPosition`, and `session` (`{ id, status, kind }` — the rolled-up run session, or `null` for a run with no session).
- `cancellationReasonCode` is a stable code (e.g. `USER_SINGLE`, `LOGIN_FLOW_FAILED`) for `CANCELLED` runs, else `null`.
- Prefer the `session.status` (or `get_run_session`) to decide whether the whole run finished; the member `status` only reflects this one member.

### get_project_test_summary

- Input: `{ projectId }`
- Returns: `total` test case count, `byStatus` breakdown, and `byKind` breakdown (`TEST` vs `LOGIN_FLOW`).

### run_test_case

- Input: `{ testCaseId, overrides? }`
- Queues one test run for the test case.
- Optional `overrides` fields: `url`, `prompt`, `steps`, `browserConfig`, `requestedDeviceId`, `requestedRunnerId`.
- Validation:
  - `requestedDeviceId` is allowed only when Android targets exist.
  - `requestedRunnerId` is allowed only when Android targets exist.
  - Android runs require a single resolved `requestedDeviceId`; if selectors are ambiguous, queueing is rejected.
  - `requestedDeviceId` must match one of the Android target device selectors in the final run configuration.
  - `requestedRunnerId` must match Android target runner scopes when runner scopes are present.
  - When Android targets contain multiple runner scope IDs and no `requestedRunnerId` override is provided, run queuing is rejected as ambiguous.
  - Auto-inference of `requestedDeviceId`/`requestedRunnerId` is applied only when the resolved target value is unique across Android targets.
- Creates a SINGLE run session and queues its members (login-flow prefixes + the test). The returned `runId` is the test member; use `get_run_session` on its `runSessionId` to watch the whole session.
- Uses durable queue path and returns: `runId`, `status`, `requiredCapability`, `requestedDeviceId`, `requestedRunnerId`.

### run_test_group

- Input: `{ projectId, testGroupId }`
- Queues a GROUP run session: each configured login flow runs first (establishing a reusable baseline), then the group's test cases run in order.
- Rejected with `409` if the group already has a run in progress, `404` if the group is missing/soft-deleted, `400` if it has no test cases.
- The group's configured retry policy applies and is snapshotted onto the session, so failed cases may be re-run before the session settles. See [Retry attempts](#retry-attempts).
- Returns: `{ sessionId }`. Watch it with `get_run_session`.

### get_run_session

- Input: `{ runSessionId }`
- Returns the session's rolled-up `status` and `kind`, `testGroupId`, timestamps, `retryPolicy`, `retryPending`, and a `members` array with one entry per case (`id`, `testCaseId`, `kind`, `sessionPosition`, `attempt`, `status`, `error`, `cancellationReasonCode`, `previousAttempts`).
- Use this (not `get_test_run` on a single member) to tell whether a whole group/login-flow run settled, and read the session `status` rather than inferring it from the members. See [Retry attempts](#retry-attempts).

### list_run_sessions

- Input: `{ projectId, testGroupId?, limit? }` (default limit 20, max 50)
- Returns a project's run sessions, most recent first, optionally scoped to one test group. Each entry: `id`, `kind`, `status`, `testGroupId`, `memberCount`, timestamps. `memberCount` counts cases, not attempts, so it does not grow when a group retries.

### list_test_runs

- Input: `{ projectId?, testCaseId?, runSessionId?, status?, from?, to?, limit?, cursor?, include? }`
- Returns paginated runs visible to the authenticated user (`deletedAt IS NULL`).
- Each run includes `kind`, `runSessionId`, `sessionPosition`, and `cancellationReasonCode` (stable code for `CANCELLED` runs, else `null`) alongside the existing fields. Login-flow prefix members appear as their own runs labeled by `kind`/`runSessionId`.
- `runSessionId` filters to all members of one run session.
- `include` supports:
  - `events`: per-run event list (up to 100 events per run).
  - `artifacts`: run file snapshots and event artifact keys with signed URLs when available.

### manage_project_configs

- Input: `{ projectId, upsert?, remove? }`
- Upserts project configs by normalized config name and removes configs in the same call.
- `FILE` upserts are skipped with warnings (upload unsupported in MCP).
- Removing existing `FILE` configs triggers best-effort object-store cleanup.
- Returns created/updated/removed counts, warnings, cleanup result, and sorted latest configs.

### list_runner_inventory

- Input: `{ projectId }`
- Returns team-scoped runner overview and device inventory for the project.
- Includes Android selector-ready options:
  - `connectedDevices` (serial selector)
  - `emulatorProfiles` (profile selector)
- Used by agents to ask users for concrete device/profile selection before create/run.

## Runtime Notes

- Always cancel through durable run state updates (`CANCELLED` + lease cleanup), never through in-memory queue paths.
- Durable cancellation uses an active-status write predicate to avoid overwriting terminal run states during races.
- Do not add batch update semantics to `update_test_case`; keep one-test-case-per-call behavior.
- `run_test_case` shares the same queue semantics as `/api/test-runs/dispatch` (capability selection, requested device checks, and file snapshot copy).
- Android device resolution uses runner inventory aliases (serial/name/profile metadata) from team-scoped runner inventory surfaced in `Team Settings -> Runners`. When no match is found, the raw input is used as emulator profile name and a warning is returned.
