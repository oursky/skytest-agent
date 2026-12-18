# GreenTest Rename (SkyTest → GreenTest)

On 2026-12-17 the product was renamed from SkyTest to GreenTest. The change is a clean break:
no old environment variable, workspace path, or command name still resolves. This document records
the rename map so operators and maintainers can migrate running deployments.

## What changed

| Area | Old | New |
| --- | --- | --- |
| Env prefix | `SKYTEST_*` | `GREENTEST_*` |
| Version env | `NEXT_PUBLIC_SKYTEST_VERSION` | `NEXT_PUBLIC_GREENTEST_VERSION` |
| Runtime workspace | `.skytest/skytest.yaml` | `.greentest/greentest.yaml` |
| Instance lock | `.skytest/instance.lock.yaml` | `.greentest/instance.lock.yaml` |
| Catalog glob | `.skytest/tests/**/*.case.yaml` | `.greentest/tests/**/*.case.yaml` |
| CLI state dir | `.skytest-dev` / `SKYTEST_STATE_DIR` | `.greentest-dev` / `GREENTEST_STATE_DIR` |
| Runner home | `~/.skytest-agent` | `~/.greentest-agent` |
| Runner env file | `~/.config/skytest/runner.env` | `~/.config/greentest/runner.env` |
| macOS keychain service | `skytest-agent-runner` | `greentest-agent-runner` |
| CLI binary | `skytest-runner` | `greentest-runner` |
| Workspaces | `@skytest/web`, `@skytest/cli`, `@skytest/macos-runner`, `@skytest/runner-protocol` | `@greentest/web`, `@greentest/cli`, `@greentest/macos-runner`, `@greentest/runner-protocol` |
| Root package | `skytest-agent` | `greentest-agent` |
| MCP server key | `skytest` | `greentest` |
| Chrome Bridge header | `x-skytest-bridge-token` | `x-greentest-bridge-token` |
| Team cookie | `skytest_current_team` | `greentest_current_team` |
| Local Postgres db | `skytest_agent` | `greentest_agent` |
| Local S3 bucket | `skytest-agent` | `greentest-agent` |
| Local MinIO image | `skytest-minio:local` | `greentest-minio:local` |
| Skills | `/skytest`, `/skytest-fix`, `/linear-bug-to-skytest` | `/greentest`, `/greentest-fix`, `/linear-bug-to-greentest` |
| Page title / brand | `SkyTest Agent` | `GreenTest Agent` |

External resources that live outside this repository keep their old names until they are renamed
separately: the GitHub repository `oursky/skytest-agent`, the image `ghcr.io/oursky/skytest-agent`,
the Homebrew tap `oursky/skytest` (`oursky/homebrew-skytest`), the hosted domain `skytest.ai`, and the
staging host `staging.skytest.app`.

## Operator migration

1. Rename every `SKYTEST_*` key in the deployment environment to `GREENTEST_*`, keeping values
   unchanged. `GREENTEST_BASE_URL` must be present: when it is missing the identity layer falls back
   to `http://localhost:3000`, so the Better Auth issuer, JWKS, OAuth consent screen, and MCP
   resource metadata all point at the wrong origin without any startup error.
2. Move the runtime workspace directory to `.greentest` and rename `skytest.yaml` to
   `greentest.yaml`; update the `catalog.include` glob to `.greentest/tests/**/*.case.yaml`.
3. Rename the database and the object-storage bucket, copying the data instead of recreating it:
   `ALTER DATABASE skytest_agent RENAME TO greentest_agent;` and
   `aws s3 sync s3://skytest-agent s3://greentest-agent`.
4. Recreate the runner: the CLI binary, its state directory, and the macOS keychain entry were
   renamed, so paired runners must be re-paired.
5. Ship the Chrome extension update that sends `x-greentest-bridge-token`. Until the extension and
   the control plane move together, every bridge run is rejected.
6. Re-add the MCP server under the new `greentest` name; clients configured with the old
   `skytest` server key stop resolving.
7. Publish the renamed Homebrew formula (`greentest-runner.rb`) before advertising
   `brew install greentest-runner`; existing installs point at the previous formula name.

## Local development

`make bootstrap` recreates the local workspace with the new names. The local Postgres database and
MinIO bucket were migrated in place during the rename; the previous Docker volumes
(`docker_skytest-local-postgres`, `docker_skytest-local-minio`) and the `skytest-agent` bucket were
kept for rollback and can be removed once the new stack is confirmed healthy.

## Notes for maintainers

- The env prefix is `GREENTEST_`, not `TEST_`: the repository already uses `TEST_STATUS`, `TEST_RUN`,
  and `TEST_GROUP_*` as domain constants, and a `TEST_` env prefix would collide with them.
- The CLI invokes itself through `npm run greentest-runner -- init`. Do not shorten it to
  `npm run test`, which runs the Vitest suite.
- `npm run verify` fails on the `audit` step while the known `npm audit` advisories for `vite`, `ws`,
  `undici`, `unzipper`, and `zod` are unresolved. Every other gate (lint, TypeScript, route and
  protocol checks, client-import boundaries, hotspot limits, config/i18n guardrails, runner-contract
  centralization, override drift, lockfile CVE floors) passes.
- `next build` needs the root `.env.local` in the environment; Next.js only loads env files from
  `apps/web/`, so run the build as `set -a; . ./.env.local; set +a; npm run build`.