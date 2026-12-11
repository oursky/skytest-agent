# Chrome Bridge browser backend

**Status:** implemented (Phases 1-2 of the adoption plan). Not yet enabled by default.
**Audience:** maintainers of the browser runtime, the control-plane deployment, and the run result viewer.

## What this is

SkyTest browser runs originally had exactly one execution path: the web process launched
its own headless Chromium (`chromium.launch`) with an empty profile. That backend cannot
reuse a real browser profile, so authenticated targets needed a login-flow prefix plus a
`storageState` transfer.

The **Chrome Bridge backend** drives a desktop Chrome running on a *remote runner laptop*,
through the [Midscene Chrome extension](https://chromewebstore.google.com/detail/midscene/gbldofcpkknbggpkmbdaefngejllnief)
and the `AgentOverChromeBridge` client shipped in `@midscene/web/bridge-mode`.

```
Runner laptop (visible Chrome + Midscene extension)
        │  socket.io ws://<control-plane>:3766?token=<pairing token>
        ▼
apps/web (control plane)
  chrome-bridge/bridge-auth-proxy.ts   ← validates the pairing token, forwards raw traffic
        │  127.0.0.1:3767
        ▼
  @midscene/web/bridge-mode AgentOverChromeBridge
        │  aiAct / aiAssert / aiQuery (model calls stay on the control plane)
        ▼
  test-runner.ts → executeSteps → run events / screenshots / SSE
```

The extension is the *browser side*; the control plane is the *client side*. Model
credentials never leave the control plane, and the extension's own Playground model
settings are irrelevant to runs.

## Decision record

- **Adopt the upstream extension instead of forking it.** Upstream is MIT and its
  `apps/chrome-extension` is buildable, but it depends on `workspace:*` packages from the
  Midscene monorepo (`@midscene/core`, `@midscene/playground`, `@midscene/report`,
  `@midscene/visualizer`). A fork is a separate release train. Revisit only if branding,
  auto-update, or multi-laptop support demands it.
- **Serve AI steps only.** The bridge exposes no Playwright `Page`, so `playwright-code`
  steps, Playwright locators, and `@playwright/test` `expect` cannot run on it. Those runs
  are rejected at *dispatch time* (`browser-backend-capabilities.ts`) rather than failing
  halfway through a step.
- **Never expose the upstream bridge server.** Its only access control is an
  `origin: chrome-extension://` check plus a human approval click; it has no credentials.
  It stays bound to loopback behind `BridgeAuthProxy`, which requires a shared pairing
  token.
- **One bridge run at a time.** The upstream server accepts a single client and drives a
  single tab. `bridge-slot.ts` serializes bridge runs; concurrent bridge runs queue.

## Repository surface

| Path | Responsibility |
|---|---|
| `apps/web/src/lib/runtime/browser-backend.ts` | Backend contract, target handle, agent interface, capability matrix |
| `apps/web/src/lib/runtime/playwright-browser-backend.ts` | Playwright backend (browser/context/page, network guard, console capture, storage state, WebAuthn) |
| `apps/web/src/lib/runtime/chrome-bridge/bridge-auth-proxy.ts` | Token-authenticating front door for the bridge server |
| `apps/web/src/lib/runtime/chrome-bridge/bridge-host.ts` | Bridge server lifecycle, agent creation, unhandled-rejection guard |
| `apps/web/src/lib/runtime/chrome-bridge/chrome-bridge-backend.ts` | `BrowserBackend` implementation over `AgentOverChromeBridge` |
| `apps/web/src/lib/runtime/chrome-bridge/bridge-slot.ts` | Serializes bridge runs (single client, single tab) |
| `apps/web/src/lib/runtime/chrome-bridge/bridge-errors.ts` | Maps raw bridge failures onto run failure codes |
| `apps/web/src/lib/runtime/browser-backend-capabilities.ts` | Dispatch-time capability validation |
| `apps/web/src/lib/runtime/browser-screenshot.ts` | Shared screenshot capture/emission for both backends |

The backend is selected per browser target through `BrowserConfig.backend`
(`'playwright' | 'chrome-bridge'`); `resolveBrowserBackendKind()` collapses a run's
targets to one backend, and `normalizeBrowserConfig()` defaults it to `playwright`.

## Configuration

| Env var | Default | Purpose |
|---|---|---|
| `SKYTEST_CHROME_BRIDGE_ENABLED` | `false` | Enables the backend. Disabled backends are rejected at dispatch. |
| `SKYTEST_CHROME_BRIDGE_PAIRING_TOKEN` | empty (required) | Shared secret the extension must present. |
| `SKYTEST_CHROME_BRIDGE_ALLOWED_EXTENSION_IDS` | empty (any `chrome-extension://` origin) | Comma-separated extension ids allowed to connect. Pin the runner extension here. |
| `SKYTEST_CHROME_BRIDGE_REQUIRE_TOKEN` | `false` | Reject extension connections that carry no pairing token. |
| `SKYTEST_CHROME_BRIDGE_PUBLIC_HOST` | `0.0.0.0` | Interface the authenticated proxy binds to. |
| `SKYTEST_CHROME_BRIDGE_PUBLIC_PORT` | `3766` | Port the extension connects to. |
| `SKYTEST_CHROME_BRIDGE_INTERNAL_PORT` | `3767` | Loopback port of the upstream bridge server. |
| `SKYTEST_CHROME_BRIDGE_ALLOWED_HOSTS` | empty (no restriction) | Comma-separated host allowlist for bridge runs. Recommended in production. |

### How the endpoint authenticates

The published extension cannot present a credential. Its socket.io client always sends its
own `query`, and socket.io-client only copies a URL query when no query is set, so a
`?token=` in the Bridge Server URL is silently dropped before the handshake. Treating the
token as the only gate therefore rejects every real extension connection.

The proxy accepts a request when either the pairing token matches, or, with
`SKYTEST_CHROME_BRIDGE_REQUIRE_TOKEN=false`, the `Origin` header is a `chrome-extension://`
origin listed in `SKYTEST_CHROME_BRIDGE_ALLOWED_EXTENSION_IDS`. Browser origins and
tokenless non-extension clients are rejected. Pinning the extension id is the strongest gate
the upstream transport allows, and it is why the id must be configured before the endpoint
is exposed beyond a private network.

The authenticated proxy opens when the **browser worker** starts (`make dev` sets
`SKYTEST_BROWSER_WORKER=true`). The upstream bridge server it forwards to binds only while
a run holds a connection, because it is created per run. A runner laptop therefore keeps
retrying (the extension retries every 3 s) and connects when the run begins, which is also
when the approval prompt appears. Runs execute in that worker process; the web process
never binds the bridge port. Verify the endpoint with:

```bash
set -a; . ./.env.local; set +a
npm run --workspace @skytest/web smoke:chrome-bridge probe
```

The probe reports `401` without a token (expected) and `502` with one while no run is
active, because the upstream server is not bound yet.

The same script has a `direct <url>` mode for the laptop itself, which attaches to the
extension on `127.0.0.1:3768` without the control plane in the path.

## Laptop setup (operator steps)

1. Install the **version-matched** extension build from the Midscene GitHub release that
   matches the pinned `@midscene/web` version (currently `midscene-extension-v1.12.8.zip`).
   Do **not** use the Chrome Web Store build: it always serves the latest release, and the
   bridge protocol is version-coupled but not version-checked.
2. Open the extension side panel → **Bridge Mode**.
3. Set **Bridge Server URL** to the control plane endpoint, including the pairing token:
   `ws://<control-plane-host>:3766?token=<pairing token>`.
4. Start Bridge Mode. The badge shows a yellow dot while listening.
5. On the first run, click **Allow** (optionally **Remember this choice**) when the
   extension asks whether the control plane may control the browser. The prompt
   auto-denies after 30 seconds.
6. Keep the browser window open on a normal `http(s)` tab. The extension cannot attach to
   `chrome://` pages, and it needs the `debugger` permission.

## Capability matrix

| Capability | Playwright backend | Chrome Bridge backend |
|---|---|---|
| `aiAct` / `aiAssert` / `aiQuery` | yes | yes |
| `playwright-code` steps | yes | **no** — no Playwright `Page` |
| Screenshots | yes (JPEG, configurable quality) | yes (PNG only) |
| Per-request SSRF network guard (`context.route`) | yes | **no** — use `SKYTEST_CHROME_BRIDGE_ALLOWED_HOSTS` |
| Browser console capture | yes | **no** |
| Storage-state / login-flow transfer | yes | **no** — the laptop profile is already authenticated |
| Virtual WebAuthn authenticator | yes | **no** |
| Viewport / user-agent emulation | yes | **no** — the laptop window size governs |
| Multiple browser targets per run | yes | **no** — one tab per run |
| Directory upload | yes | **no**; single-file upload works |
| Visible browser | no (headless) | yes |

## Invariants

1. **The bridge server never binds a public interface.** Only `BridgeAuthProxy` does, and
   only with a configured pairing token.
2. **A bridge run holds `bridge-slot` from target open to target close.** Never open two
   bridge targets concurrently in one process.
3. **Bridge failures are infrastructure failures.** `run-failure-classifier.ts` maps them
   to `CHROME_BRIDGE_UNAVAILABLE` / `INFRA_BROWSER`, never to `TEST_ASSERTION` or
   `TEST_SCRIPT`, so a denied approval is not reported as a product defect.
4. **Unsupported combinations fail at dispatch.** If you add a new step type or browser
   feature that needs a Playwright `Page`, extend
   `validateBrowserBackendSupport()` in the same change.
5. **Upstream `server.listen()` runs in a floating promise.** A bind failure surfaces as an
   unhandled rejection, which would exit the process. `bridge-host.ts` installs a scoped
   `unhandledRejection` listener while the host is active; do not remove it without
   replacing the upstream client.

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| Run fails immediately with "disabled" | `SKYTEST_CHROME_BRIDGE_ENABLED` not `true` | Enable it and restart |
| Run fails with "pairing token" | `SKYTEST_CHROME_BRIDGE_PAIRING_TOKEN` empty | Set it and restart |
| `CHROME_BRIDGE_UNAVAILABLE` / "No Chrome extension is connected" | Extension not in Bridge Mode, wrong URL, or control plane unreachable | Check the Bridge panel URL/port and the network path |
| "connection was denied" | The operator denied, or the 30 s prompt expired | Re-run and click Allow / Remember |
| "did not respond in time" | Extension connected but the tab never loaded, or the debugger failed to attach | Reload the extension, verify the target URL is reachable from the laptop |
| Steps fail with "Code mode is not supported by" | Test case mixes `playwright-code` steps into a bridge target | Split the test case, or use the Playwright backend |
| Screenshots look lower quality | Bridge only returns PNG, independent of `SKYTEST_SCREENSHOT_*` | Expected |

## Known gaps

- The target configuration panel can now select the backend, so a bridge run can be started
  from `/run`. Still missing are the pairing code display, a live "extension connected"
  status, and a setup page. Those values are available from
  `getChromeBridgeHost().getStatus()`.
- Only one runner laptop can connect at a time (upstream bridge server accepts one client).
- No permission-scoped pairing tokens: one shared token per control plane.
- No `Remote Chrome (CDP)` backend yet. If remote `playwright-code` execution becomes a
  requirement, that is the path — `chromium.connectOverCDP()` against a laptop Chrome
  started with `--remote-debugging-port` preserves every Playwright semantic, including
  the network guard.

## Rollout plan and acceptance criteria

Phases 1-2 (abstraction + bridge backend) are implemented. The remaining phases are
sequenced so the backend is never enabled for operators before it is safe to use.

| Phase | Scope | Done when |
|---|---|---|
| 0 — Spike | Install the version-matched extension on one real runner laptop, point Bridge Mode at a staging control plane, verify the token-in-URL handshake survives socket.io, run one `aiAct` and one screenshot | A run completes end to end against a logged-in internal app; approval latency and reconnect behaviour are recorded |
| 1 — Abstraction | `BrowserBackend` seam, Playwright implementation, `test-runner` refactor | Existing Playwright runs produce identical events, screenshots, and pass/fail; runtime tests green |
| 2 — Bridge backend | Host, auth proxy, capability pre-flight, slot serialization, failure classification | A single-member AI-step test case runs against the laptop; denial, no-client, and disconnect produce `CHROME_BRIDGE_UNAVAILABLE`; `playwright-code` and login-flow cases are rejected at dispatch |
| 3 — Operator surface | Pairing endpoint + live status + setup page, i18n in all three locales, and a `GET /api/chrome-bridge/status` route behind the team guard | An operator can pair a laptop and see connected/waiting state without reading env vars |
| 4 — Hardening | Per-laptop pairing tokens (hashed, revocable, rotating), run-event surfacing of "waiting for approval", metrics for wait/approval/disconnect rates | Two laptops pair independently; a stolen token grants nothing after revocation |
| 5 — Optional CDP backend | `chromium.connectOverCDP()` backend for remote `playwright-code` | An existing `playwright-code` test case runs unchanged against the laptop and the SSRF guard still blocks disallowed hosts |

## Decisions and their rationale

- **Shared pairing token, not per-laptop tokens.** The upstream extension accepts a single
  Bridge Server URL with no token field beyond the URL, so the first slice uses one secret
  per control plane. Per-laptop tokens need either an extension change or a credential
  lookup keyed on the socket handshake; deferred to Phase 4 because a single-laptop MVP
  gains nothing from it.
- **Serialized bridge runs instead of parallel ones.** The upstream server accepts one client
  and drives one tab. Adding parallel bridge runs would require forking the extension or
  vendoring the server, which the capability matrix does not yet justify.
- **No attempt to make `playwright-code` work over the bridge.** A translation layer would
  have to emulate Playwright locators and `@playwright/test` matchers, which would be a
  worse product than a CDP backend that preserves Playwright semantics. Phase 5 exists for
  that requirement if it appears.
- **Operator runbooks stay out of `docs/maintainers/`.** Per repo policy the operator-facing
  setup text belongs in-product (Phase 3), so the laptop steps above are a maintainer
  reference, not the operator documentation.
