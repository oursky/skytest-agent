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
| `SKYTEST_CHROME_BRIDGE_PUBLIC_HOST` | `0.0.0.0` | Interface the authenticated proxy binds to. |
| `SKYTEST_CHROME_BRIDGE_PUBLIC_PORT` | `3766` | Port the extension connects to. |
| `SKYTEST_CHROME_BRIDGE_INTERNAL_PORT` | `3767` | Loopback port of the upstream bridge server. |
| `SKYTEST_CHROME_BRIDGE_ALLOWED_HOSTS` | empty (no restriction) | Comma-separated host allowlist for bridge runs. Recommended in production. |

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

- No operator UI yet: pairing code display, live "extension connected" status, and a
  setup page are not built. The endpoint and status are available from
  `getChromeBridgeHost().getStatus()`.
- Only one runner laptop can connect at a time (upstream bridge server accepts one client).
- No permission-scoped pairing tokens: one shared token per control plane.
- No `Remote Chrome (CDP)` backend yet. If remote `playwright-code` execution becomes a
  requirement, that is the path — `chromium.connectOverCDP()` against a laptop Chrome
  started with `--remote-debugging-port` preserves every Playwright semantic, including
  the network guard.
