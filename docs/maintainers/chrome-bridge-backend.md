# Chrome Bridge browser backend

**Status:** implemented (Phases 1-2 of the adoption plan). Not yet enabled by default.
**Audience:** maintainers of the browser runtime, the control-plane deployment, and the run result viewer.

## What this is

GreenTest browser runs originally had exactly one execution path: the web process launched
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
| `GREENTEST_CHROME_BRIDGE_ENABLED` | `false` | Enables the backend. Disabled backends are rejected at dispatch. |
| `GREENTEST_CHROME_BRIDGE_PAIRING_TOKEN` | empty (required) | Shared secret the extension must present. |
| `GREENTEST_CHROME_BRIDGE_ALLOWED_EXTENSION_IDS` | empty (any `chrome-extension://` origin) | Comma-separated extension ids allowed to connect. Only consulted when the token is not required. |
| `GREENTEST_CHROME_BRIDGE_REQUIRE_TOKEN` | `true` | Reject connections that carry no pairing token. |
| `GREENTEST_CHROME_BRIDGE_PUBLIC_HOST` | `0.0.0.0` | Interface the authenticated proxy binds to. |
| `GREENTEST_CHROME_BRIDGE_PUBLIC_PORT` | `3766` | Port the extension connects to. |
| `GREENTEST_CHROME_BRIDGE_PUBLIC_URL` | empty (use host and port) | URL the extension connects to when the bridge shares a tunnel hostname. Set it to the tunnel URL without a port. |
| `GREENTEST_CHROME_BRIDGE_INTERNAL_PORT` | `3767` | Loopback port of the upstream bridge server. |
| `GREENTEST_CHROME_BRIDGE_ALLOWED_HOSTS` | empty (no restriction) | Comma-separated host allowlist for bridge runs. Recommended in production. |

### How the endpoint authenticates

The pairing token is the credential. The published extension carries it: its socket.io
client sets its own `query` (`version`), but engine.io overwrites that query with the
query string of the Bridge Server URL, so a `?token=` in the URL reaches the proxy intact.
The extension's own `version` query is what gets dropped, and the upstream bridge server
only logs it. This was measured against the released `midscene-extension-v1.12.8` bundle
running in Chromium: the extension requested
`/socket.io/?token=<pairing token>&EIO=4&transport=websocket` with an
`Origin: chrome-extension://<id>` header.

The proxy accepts a request when the pairing token matches. With
`GREENTEST_CHROME_BRIDGE_REQUIRE_TOKEN=false` it also accepts a request whose `Origin`
header is a `chrome-extension://` origin listed in
`GREENTEST_CHROME_BRIDGE_ALLOWED_EXTENSION_IDS`. That fallback exists only for
troubleshooting, because `Origin` is a forgeable HTTP header: `curl` can set it, so it
stops browsers but not scripted attackers. Keep `GREENTEST_CHROME_BRIDGE_REQUIRE_TOKEN=true`
on any endpoint reachable from a network.

The token travels in a URL, so it lands in the tunnel's access logs. Rotate it
(`GREENTEST_CHROME_BRIDGE_PAIRING_TOKEN`) and re-pair the extension when that matters.

The authenticated proxy opens when the **browser worker** starts (`make dev` sets
`GREENTEST_BROWSER_WORKER=true`). The upstream bridge server it forwards to binds only while
a run holds a connection, because it is created per run. A runner laptop therefore keeps
retrying (the extension retries every 3 s) and connects when the run begins, which is also
when the approval prompt appears. Runs execute in that worker process; the web process
never binds the bridge port. Verify the endpoint with:

```bash
set -a; . ./.env.local; set +a
npm run --workspace @greentest/web smoke:chrome-bridge probe
```

The probe reports `401` without a token (expected), `502` with one while no run is
active, because the upstream server is not bound yet, and `401` for a request that
carries the extension `Origin` header but no token. That last case is the one that
matters: `Origin` is forgeable, so it must not stand in for the token.

The extension also opens a tokenless connection to its default local endpoint when it
loads. That attempt is rejected on purpose, and the worker log records it as
`Rejected an unauthorized bridge handshake` with `tokenPresented: false`.

The same script has a `direct <url>` mode for the laptop itself, which attaches to the
extension on `127.0.0.1:3768` without the control plane in the path.

## Laptop setup (operator steps)

1. Install the **version-matched** extension build from the Midscene GitHub release that
   matches the pinned `@midscene/web` version (currently `midscene-extension-v1.12.8.zip`).
   Do **not** use the Chrome Web Store build: it always serves the latest release, and the
   bridge protocol is version-coupled but not version-checked.
2. Open the extension side panel → **Bridge Mode**.
3. Press **Stop** if the panel shows Bridge Mode already running. The **Bridge Server URL**
   field is disabled while Bridge Mode runs, so the URL cannot be edited until it stops.
4. Expand **Use remote server (optional)** and set **Bridge Server URL** to the control
   plane endpoint, including the pairing token.
   The reachable URL depends on how the bridge is exposed, and **a tunnel that forwards
   one hostname must not carry a port**, because the tunnel does not forward one:
   - Direct deployment, bridge port reachable:
     `ws://<control-plane-host>:3766/?token=<pairing token>`
   - Behind a tunnel that forwards one hostname and routes the bridge by path:
     `wss://<tunnel-host>/?token=<pairing token>`

   Set `GREENTEST_CHROME_BRIDGE_PUBLIC_URL` to the tunnel URL so the control plane
   reports the reachable endpoint instead of an unreachable port.
5. Press **Start**. The badge shows a yellow dot while listening.
6. On the first run, click **Allow** (optionally **Remember this choice**) when the
   extension asks whether the control plane may control the browser. The prompt
   auto-denies after 30 seconds. A run that reaches the bridge and still fails with
   `Connection lost, reason: client namespace disconnect` failed at this prompt, not at
   the network.
7. Keep the browser window open on a normal `http(s)` tab. The extension cannot attach to
   `chrome://` pages, and it needs the `debugger` permission.

The extension does not reconnect on its own: its socket.io client sets `reconnection: false`,
so the panel must be stopped and started again after a tunnel drop.

To separate a network problem from an endpoint problem, run the probe on the **control
plane host**:

```bash
npx tsx apps/web/scripts/smoke/chrome-bridge-check.ts remote
```

It reports `401` without a token and `200` or `502` with one. Anything else means the
public endpoint is not reachable from the control plane host, or the token differs.

The runner laptop may have only the Chrome extension, with no repository or Node. Check
the endpoint from its own browser instead: open `<control-plane-url>/chrome-bridge/check`,
paste the pairing token, and run the check. The page reports the same `401` / `200` /
`502` results. The ngrok free tier shows a warning page on the first browser visit to the
tunnel; press **Visit Site** to continue. The extension itself connects with a WebSocket
upgrade, which the warning page does not intercept (measured `101 Switching Protocols`
through the tunnel), so the extension does not need the click-through.

## Capability matrix

| Capability | Playwright backend | Chrome Bridge backend |
|---|---|---|
| `aiAct` / `aiAssert` / `aiQuery` | yes | yes |
| `playwright-code` steps | yes | **no** — no Playwright `Page` |
| Screenshots | yes (JPEG, configurable quality) | yes (PNG only) |
| Per-request SSRF network guard (`context.route`) | yes | **no** — use `GREENTEST_CHROME_BRIDGE_ALLOWED_HOSTS` |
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
| Run fails immediately with "disabled" | `GREENTEST_CHROME_BRIDGE_ENABLED` not `true` | Enable it and restart |
| Run fails with "pairing token" | `GREENTEST_CHROME_BRIDGE_PAIRING_TOKEN` empty | Set it and restart |
| Worker log shows `Rejected an unauthorized bridge handshake` with `tokenPresented: false` | The extension connected without a token, usually its default local endpoint | Set the Bridge Server URL to include `?token=<pairing token>` |
| Worker log shows `tokenPresented: true` on a rejection | The token in the Bridge Server URL does not match `GREENTEST_CHROME_BRIDGE_PAIRING_TOKEN` | Copy the token from the env file exactly, then restart the worker |
| Run fails with "did not respond in time" and the worker log shows no bridge traffic at all | The extension could not reach the endpoint, usually a port on a tunnel URL | Use the URL without a port, or set `GREENTEST_CHROME_BRIDGE_PUBLIC_URL` |
| Run fails with "Connection lost, reason: client namespace disconnect" | The extension reached the bridge but the approval prompt was not answered within 30 s | Approve the prompt in the extension, or tick "Remember this choice" |
| The extension shows "Listening" but no run ever connects | The **Bridge Server URL** was never applied, because the field is disabled while Bridge Mode runs | Press **Stop**, set the URL, then press **Start** |
| The extension stopped connecting after a while | The tunnel session dropped and the extension does not reconnect on its own | Stop and start Bridge Mode again, and check the ngrok session log |
| `CHROME_BRIDGE_UNAVAILABLE` / "No Chrome extension is connected" | Extension not in Bridge Mode, wrong URL, or control plane unreachable | Check the Bridge panel URL/port and the network path |
| "connection was denied" | The operator denied, or the 30 s prompt expired | Re-run and click Allow / Remember |
| "did not respond in time" | Extension connected but the tab never loaded, or the debugger failed to attach | Reload the extension, verify the target URL is reachable from the laptop |
| Steps fail with "Code mode is not supported by" | Test case mixes `playwright-code` steps into a bridge target | Split the test case, or use the Playwright backend |
| Screenshots look lower quality | Bridge only returns PNG, independent of `GREENTEST_SCREENSHOT_*` | Expected |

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

- **Shared pairing token, not per-laptop tokens.** The extension accepts a single Bridge
  Server URL, and it does carry a `?token=` from that URL through to the handshake, so the
  first slice uses one secret per control plane. Per-laptop tokens need a credential
  lookup keyed on the socket handshake; deferred to Phase 4 because a single-laptop MVP
  gains nothing from it.
- **The token is the gate, not the extension origin.** The `Origin` header is set by the
  client and any scripted client can set it, so pinning the extension id cannot stop a
  determined attacker who has the token. The token is compared with
  `timingSafeEqual`, so it is the credential and the origin pin is defence in depth.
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
