# Midscene Upgrade Advisory (1.12.8 → 1.19.2)

**Status:** decision record + implementation plan. Not yet implemented.
**Audience:** maintainers of the SkyTest runtime, the Android runner, and the team AI settings.

## Current state

- `apps/web/package.json:56-57` pins `@midscene/web` and `@midscene/android` to `1.12.8` (exact, no caret).
- The repo consumes Midscene through **six import sites only**:

  | Import | Site |
  |---|---|
  | `@midscene/web/playwright` → `PlaywrightAgent` | `apps/web/src/lib/runtime/test-runner.ts:2`, `apps/web/src/lib/runtime/assertion-verifier.ts:3` |
  | `@midscene/web/bridge-mode` → `AgentOverChromeBridge` | `apps/web/src/lib/runtime/chrome-bridge/bridge-host.ts:1` (Chrome Bridge backend, see `docs/maintainers/chrome-bridge-backend.md`) |
  | `@midscene/shared/env/types` → `MODEL_FAMILY_VALUES`, `TModelFamily` | `apps/web/src/lib/runtime/model-families.ts:1` |
  | dynamic `@midscene/android` → `AndroidDevice`, `AndroidAgent` | `apps/web/src/lib/android/device-manager.ts:491`, `apps/web/src/lib/android/emulator-pool.ts:426` |

  The bridge import carries version-coupled wire protocol requirements (event names,
  device method names, and the extension build). Any `@midscene/web` bump must be paired
  with the matching extension release on every runner laptop.

- **No Midscene report or dump object is ever read.** Pass/fail comes from thrown exceptions only.
  The repo is therefore a shallow consumer, and the upgrade blast radius is mostly dependency-policy, not API.
- Model slots configured today: **default/main, planning, insight** (`apps/web/src/lib/runtime/midscene-env.ts:88-124`).
  There is **no locate slot**, no per-slot base URL, and no per-slot API key.
- Node runtime is already `v24.22.3` (`.nvmrc`), so the upstream `engines` bump is not a blocker.

## Release catalogue after 1.12.8

Only releases with a bearing on this repo are listed; patch releases that only touch Midscene's own
CI, docs site, or report UI are omitted. Full upstream notes:
<https://api.github.com/repos/web-infra-dev/midscene/releases> and <https://www.midscenejs.com/changelog>.

| Version | Date | Items that matter here |
|---|---|---|
| 1.12.9 | 2026-09-17 | Device adapter schema/types exposed; report mobile steps + player views; refactor centralizes model request lifecycle and protocol calls |
| 1.13.0 | 2026-09-20 | Unifies native Test and legacy YAML execution/reporting |
| 1.13.1 | 2026-09-22 | Test report redesign, unified timeline interactions |
| 1.13.3 | 2026-09-23 | Run health metrics + inline report assets |
| **1.14.0** | 2026-09-29 | **Responses API support** (`MIDSCENE_MODEL_PROTOCOL`, per-slot `_PROTOCOL`); `setAIContext` test node; locate result keys/aliases made configurable |
| 1.15.0 | 2026-10-10 | **`model verify` CLI**; model streaming config + call metadata; custom action readiness hook |
| 1.15.3 | 2026-10-13 | Markdown results generated after each run |
| 1.15.5 | 2026-10-16 | `aiAct` reference images preserved for independent locating; default scrolling aligned across Android/iOS/HarmonyOS |
| **1.15.6** | 2026-10-16 | **Dedicated locate model configuration** (`MIDSCENE_LOCATE_MODEL_*`); **experimental Jev model support** (`family='jev'`) |
| 1.16.0 | 2026-10-16 | Jev 1.4 support (faster, lower cost) |
| 1.16.1 | 2026-10-21 | `maxConcurrentFiles` concurrency; playground report isolation |
| 1.16.2 | 2026-10-21 | CLI reporting redesign + model usage summaries; strict locate coordinate and swipe parameter validation |
| **1.17.0** | 2026-10-23 | **ChatGPT subscription (SIWC)** + `*_MODEL_AUTH_MODE`; **Jev 1.14**; Jev integration and planning delegation restructured |
| 1.17.2 | 2026-10-28 | **Custom endpoints for System One models** (`*_MODEL_ENDPOINT`); **Jev allowed as default model** for supported tasks; Gemini 4 Argon |
| 1.17.3 | 2026-10-29 | `ant-ling` model adapter; `supportedTaskTypes` renamed to `allowedTaskTypes` |
| 1.17.6 | 2026-11-05 | CLI browser tab management; SIWC honours model proxy settings; `aiQuery` JSON arrays preserved |
| 1.17.7 | 2026-11-06 | Configurable locate prompt order/grouping; unified runtime artifact directories |
| **1.17.8** | 2026-11-11 | `tencent-hy` adapter; GPT image-edge bbox handling; scroll/swipe direction quick mappings; **transitive bump: `undici` 6→7, `appium-adb` 12→15** |
| **1.18.0** | 2026-11-16 | `qwen4`, `step` adapters; **OpenRouter reasoning parameter support** |
| 1.18.1 | 2026-11-17 | Qwen3 locate response arrays unwrapped |
| 1.18.2 | 2026-11-20 | Model scroll distances scaled from input image pixels; request vs parse retry counts separated; planner cache policy honoured across `aiAct` |
| 1.18.3 | 2026-11-27 | Locate prompts normalised from legacy YAML reference images; context/task prompt assembly moved to model boundaries |
| **1.19.0** | 2026-12-02 | **Grounding Benchmark + Model Comparison guide** (200 cases, 35 models, 10 families); `@midscene/connect`; report workspace redesign + keyboard navigation |
| **1.19.1** | 2026-12-08 | **Independent Jev decisions for ActionSpace nodes**; action models resolved on demand; usage telemetry removed |
| 1.19.2 | 2026-12-10 | Grounding cost estimator for ChatGPT Pro credits; recorder navigation cancelled on stop; report legacy bar removed |

### Capability → first version

Verified by diffing `@midscene/shared/dist/types/env/types.ts` across published versions:

| Capability | First version |
|---|---|
| `MIDSCENE_LOCATE_MODEL_*` slot, `family='jev'` | 1.15.6 |
| Per-slot `*_MODEL_PROTOCOL` (`openai-chat` / `openai-responses`) | 1.14.0 |
| Per-slot `*_MODEL_STREAM_MODE` | 1.15.0 |
| Per-slot `*_MODEL_AUTH_MODE` (`api-key` / `siwc`) | 1.16.5 (announced in 1.17.0) |
| Per-slot `*_MODEL_ENDPOINT` (System One custom endpoint) | 1.17.2 |
| `family='ant-ling'` | 1.17.3 |
| `family='tencent-hy'` | 1.17.8 |
| `family='qwen4'`, `family='step'` | 1.18.0 |
| Grounding benchmark + model comparison guide | 1.19.0 |
| Independent Jev decision client (`createJevClient`) | 1.19.1 |

## Recommendation

**Upgrade `@midscene/web` and `@midscene/android` to `1.19.2`.**

Rationale:

1. **The "supported decision model" use case is only reachable from 1.15.6 onward**, and only fully
   realised from 1.19.1. 1.19.2 is the first release that carries the locate slot, the `jev` decision
   model family, per-slot provider controls, and the independent-Jev decision path together.
2. **The benchmark tooling lands in the same line.** 1.19.0 introduces the Grounding Benchmark and the
   Model Comparison guide — exactly the instrument needed to pick a decision/locate model for a team's
   budget instead of guessing.
3. **The API surface this repo touches is stable.** Every import path and every imported symbol still
   exists at 1.19.2; `AgentOpt` and `ExecutionDump` only gained members. No removals were found.
4. **Roughly forty upstream fixes in the line are directly relevant** to grounding accuracy, scroll
   semantics, planning-cycle errors, report evidence, and Android screenshot behaviour — the classes of
   defect that show up as flaky runs in this repo.

Alternatives and why they are not the primary recommendation:

- **1.18.3** — the soak-conservative equivalent. Two weeks old, identical dependency profile, same
  locate/Jev capabilities. It lacks only the benchmark guide (1.19.0) and independent Jev decisions
  (1.19.1). Choose this if the team requires a release that has been in the wild for a fortnight.
- **1.17.3** — the zero-override-churn floor. It still has the locate slot, `jev`, `ant-ling`, SIWC and
  per-slot endpoint/protocol, and it keeps `undici` 6 and `appium-adb` 12, so the override migration
  below is unnecessary. It forgoes the benchmark guide and every 1.18/1.19 grounding fix.
- **1.15.6** — minimum version that makes the use case possible at all. Not recommended: Jev was
  experimental and the 1.16/1.17/1.18/1.19 locate fixes are all missing.

## Upgrade risks and mitigation

Ranked. Every item is verifiable against the pinned 1.12.8 tree before touching the repo.

| # | Risk | Detail | Mitigation |
|---|---|---|---|
| R1 | **Dependency-policy break at 1.17.8** | `@midscene/core` moves to `undici ^7.30.1` and `@midscene/android` to `appium-adb 15.0.9` / `sharp ^0.35.5`. The repo pins `undici 6.28.0`, `appium-adb 12.13.0`, `@appium/support 7.0.6`, `sharp 0.35.4` in `overrides`, and the `undici`/`sharp` floors in `apps/web/scripts/security/check-locked-min-versions.mjs` encode those pins. | Do the override migration first, in an isolated tree, per `dependency-upgrade-protocol.md` Steps 1-4. Re-derive the `undici` and `sharp` floors against the 7.x/0.35.5 lines and re-check the advisories. |
| R2 | **Deep import `@midscene/shared/env/types`** | Resolved through the wildcard `"./*"` export of `@midscene/shared`. `apps/web/scripts/quality/check-client-import-boundaries.mjs` hard-codes this exact specifier, so the guard script fails together with `tsc` if upstream relocates the module. | Vendor the accepted family list into `apps/web/src/lib/runtime/model-families.ts` and diff it explicitly against the new package union at upgrade time. Repoint the client-import rule at the local module. |
| R3 | **`TModelFamily` widening** | `VALID_MODEL_FAMILIES` is derived from the installed package, so upgrading silently widens what the ai-key API accepts and can invalidate stored values. `inferModelFamily` (`midscene-env.ts:61-77`) maps every unrecognised name to `gpt-5`, which is wrong for `deepseek`, `kimi`, `kimi3`, `glm-v`, `auto-glm`, `doubao-*`, `vlm-ui-tars*` and now `jev`. | Pin the accepted-family list in-repo, diff it against the new union, and replace the blanket `gpt-5` fallback with an explicit mapping or an explicit-family requirement. |
| R4 | **Deprecated agent API still in use** | `agent.setAIActContext(prompt)` (`test-runner.ts:355`, `:541`) is already deprecated in favour of `setAIContext('aiAct', context)`. It carries this repo's SECURITY RULES prompt injection. Removal upstream would be a security regression, not just a build break. | Migrate to the `aiContexts: { aiAct: ... }` constructor option while upgrading, and drop the `void` vs `Promise<void>` mismatch in `apps/web/src/types/android.ts:9`. |
| R5 | **Android surface has no compile-time coupling** | `@midscene/android` is consumed through hand-written structural interfaces (`device-manager.ts:75-103`, `emulator-pool.ts:79-104`, `apps/web/src/types/android.ts:3-17`). Upstream changes surface only at runtime. The mirrors already disagree with each other (`imeStrategy` typed in one place, not the other). | Import the real types so the compiler catches drift, and unify the `AndroidDevice` constructor type. |
| R6 | **Runner wire contract** | `packages/runner-protocol/src/index.ts:245-254` carries 8 all-optional model fields and no Midscene version. An old remote runner silently ignores new keys and then fails at run time. | Add the locate/decision fields and a Midscene version to the payload, and check `quality:check-runner-contracts`. |
| R7 | **Externalisation lists enumerate package names literally** | `tools/release/build-runner-bundle.mjs:32-35` and `apps/web/next.config.ts:25-31` list `@midscene/*` names. New upstream packages (e.g. `@midscene/connect`, 1.19.0) are not listed, so they get inlined into the macOS runner bundle or break the Next build (the failure documented at `next.config.ts:22-24`). | Re-check both lists against the 1.19.2 dependency tree. |
| R8 | **Audit allowlist rationale is version-bound** | `apps/web/scripts/security/audit-ci.mjs:8-20` allowlists nine `extract-zip` advisories reached only via `@midscene/web → puppeteer-core`. The rationale is tied to the 1.12.8 tree. | Re-derive the allowlist entries after the bump. Do not add entries to silence a regression (protocol anti-pattern). |
| R9 | **Report generation semantics** | `generateReport` / `autoPrintReportMsg` are passed for every agent. Report layout changed repeatedly upstream. The repo never parses reports, so this is operator-visibility only. | Note in the release notes that operator-facing report files under `MIDSCENE_RUN_DIR` change shape. |
| R10 | **CLI/web default-model divergence** | `apps/cli/src/runtime/runner-process-supervision.ts:56` defaults to `qwen/qwen3.6-plus` while `model-families.ts:18` uses `qwen/qwen3.6-35b-a3b`. The CLI never exports `MIDSCENE_MODEL_API_KEY` to the child process. | Reconcile while touching the env map for the new slot. |

Verified non-issues at 1.19.2: all five import paths resolve; every imported symbol still exists;
`AgentOpt` and `ExecutionDump` gained members only; `@midscene/web`'s `./playwright` subpath and
`@midscene/android`'s root export are unchanged; the Node `engines` requirement
(`^20.19.0 || ^22.12.0 || >=24.0.0`) is already satisfied by `.nvmrc` (`v24.22.3`).

## The "supported decision model" use case

### What the term maps to

Midscene has exactly four model slots (`TIntent = 'insight' | 'planning' | 'locate' | 'default'`):

| Slot | Responsibility | Env prefix |
|---|---|---|
| default | Base configuration; fallback for every slot without its own model | `MIDSCENE_MODEL_` |
| planning | Choosing the next action, multi-step and branching goals | `MIDSCENE_PLANNING_MODEL_` |
| locate | Element localization, action targets, `deepLocate` | `MIDSCENE_LOCATE_MODEL_` |
| insight | Data extraction, assertions, page understanding | `MIDSCENE_INSIGHT_MODEL_` |

Any slot without a dedicated configuration falls back to the default model. There is no fifth
"decision" slot upstream.

Two readings of "decision model", both supported:

1. **Per-slot model selection** — the team picks which model plays the deciding role for planning,
   locating and judging. The missing piece in this repo is the **locate** slot, which upstream added in
   1.15.6. Because the upstream benchmark (1.19.0) shows that *grounding accuracy, not planning, is the
   bottleneck* in E2E, splitting out a locate model is usually the highest-value change.
2. **The Jev decision model** — upstream's `jev` family is literally "a model for making choices": it
   selects the next action, locates elements, and evaluates whether a condition holds. It speaks the
   System One protocol (not OpenAI), allows only the `locate | boolean | planning` task types, and is
   fast and cheap but unsuitable for complex reasoning.

### Product design

Expose **one new team-facing field, "Decision model"**, plus the underlying locate slot:

- `aiLocateModel` / `aiLocateModelFamily` — new `Team` columns, migration required.
- The existing `aiPlanningModel` / `aiPlanningModelFamily` columns are the decision slot for planning;
  relabel them "Decision model (planning)" in the UI rather than adding a third near-duplicate column.
- **Per-slot base URL and API key are required, not optional.** The current schema has a single
  `aiBaseUrl` and a single encrypted key. Jev lives on a different provider (`api.typesafe.ai`) with a
  different protocol, so a decision model cannot be configured under the current single-provider shape.
  This is the largest piece of the feature and it is schema work, not runtime work.
- Per-slot `MIDSCENE_<SLOT>_MODEL_FAMILY` must be selectable from the pinned family list, which after
  the upgrade includes `jev`, `qwen4`, `tencent-hy`, `step` and `ant-ling`.

### Runtime wiring

The repo already passes an isolated `modelConfig` record to every agent constructor
(`midscene-env.ts:88-124`), and `process.env` is never mutated. Extending it is additive:

```
MIDSCENE_MODEL_BASE_URL / _NAME / _FAMILY          (default)
MIDSCENE_PLANNING_MODEL_BASE_URL / _NAME / _FAMILY  (decision / planning)
MIDSCENE_LOCATE_MODEL_BASE_URL / _NAME / _FAMILY    (grounding)
MIDSCENE_INSIGHT_MODEL_BASE_URL / _NAME / _FAMILY   (assertions / extraction)
MIDSCENE_<SLOT>_MODEL_API_KEY                      (per slot, when providers differ)
MIDSCENE_MODEL_TEMPERATURE
```

### Caveats that must reach the UI

- A Jev decision model cannot serve `aiQuery` / `aiString` / `aiNumber` / `aiAsk`. Keep a general-purpose
  default model configured as the fallback, otherwise extraction steps fail.
- Jev ignores `temperature`, reasoning parameters, response format and streaming — it is System One, not
  OpenAI.
- Jev caps the image longest edge at 1568 px; use the agent's `screenshotShrinkFactor` option.
- A failed Jev request does **not** auto-fall back to the default model.
- `MIDSCENE_MODEL_ENDPOINT` must be the full URL when it is not a `/systemone` path.
- Locating is the bottleneck, not planning: use the 1.19.0 benchmark (35 models, 200 cases) to pick the
  decision model. Roughly 75-85% grounding accuracy suffices for standard E2E; 90%+ for demanding cases.

### Validation

`midscene model verify` (shipped with `@midscene/cli` since 1.15.0) checks all four roles in parallel —
planning text response, insight image understanding, a real `aiLocate` call, and the default model — and
exits non-zero on failure. It is the natural acceptance test for a per-team decision model. Note that it
reads process env or `.env`, not a per-team record, so a per-team check must apply that team's
configuration to the child environment.

## Implementation checklist

Ordered per `docs/maintainers/dependency-upgrade-protocol.md`.

1. **Dependency pre-work, isolated tree first.** Migrate `undici` to the 7.x line and `appium-adb` to
   15.0.9 (with the matching `@appium/support`), re-derive the `undici` and `sharp` floors in
   `apps/web/scripts/security/check-locked-min-versions.mjs`, and confirm the resolution with
   `npm ls @midscene/* --all`. Apply the same override values to `package.json` and
   `apps/web/package.json`, or extend `overrides-drift-allowlist.json` with justification.
2. **Bump** `@midscene/web` and `@midscene/android` to `1.19.2` in `apps/web/package.json`.
3. **Pin the model family list in-repo** and diff it against the 1.19.2 union; fix `inferModelFamily`.
4. **Migrate** `setAIActContext` to the `aiContexts` constructor option.
5. **Import real `@midscene/android` types** and unify the `AndroidDevice` constructor shape.
6. **Re-check** `tools/release/build-runner-bundle.mjs`, `apps/web/next.config.ts` and
   `apps/web/scripts/security/audit-ci.mjs` against the new dependency tree.
7. **Add the locate/decision slot**: `Team` columns and migration → `team-ai-config.ts` →
   `midscene-env.ts` → `packages/runner-protocol/src/index.ts` → the teams ai-key API route →
   `TeamAiSettings.tsx` → `ai-config-doctor.ts` → the CLI env map → i18n in `en`, `zh-Hans`, `zh-Hant`.
8. **Verify**: `npm install`, `npm run --workspace @skytest/web security:check-lockfile-floors`,
   `npm run verify`. On failure run `npm run --workspace @skytest/web verify:explain` and attribute by
   checker name.
9. **Smoke** one browser run and one Android run end to end before shipping.

## References

- Upstream releases: <https://api.github.com/repos/web-infra-dev/midscene/releases>
- Upstream changelog: <https://www.midscenejs.com/changelog>
- Model overview (slot responsibilities): <https://www.midscenejs.com/model-selection>
- Model configuration by intent: <https://www.midscenejs.com/model-config>
- Model recipes, including Jev: <https://www.midscenejs.com/model-api-setup#jev>
- Grounding benchmark and model comparison: <https://www.midscenejs.com/model-comparison>
- Upgrade workflow: `docs/maintainers/dependency-upgrade-protocol.md`
