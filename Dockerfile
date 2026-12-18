FROM mcr.microsoft.com/playwright:v1.61.0-jammy AS base

WORKDIR /app

FROM base AS deps

COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/package.json
COPY apps/cli/package.json apps/cli/package.json
COPY packages/runner-protocol/package.json packages/runner-protocol/package.json

RUN npm ci --include=dev --workspaces --include-workspace-root

FROM base AS builder

COPY --from=deps /app /app
COPY . .

ARG GREENTEST_VERSION=dev
ENV NEXT_PUBLIC_GREENTEST_VERSION=$GREENTEST_VERSION

RUN npm exec --workspace @greentest/web -- prisma generate
RUN npm run build

# Drop build-only artifacts before the runner stage copies apps/web. `.next/cache` alone is ~1.1 GB
# of incremental-build state that `next start` never reads; Next recreates what it needs at runtime.
# This has to happen here, not in the runner stage — deleting after COPY leaves the bytes in the
# parent layer, so the image and every pull stay the same size.
RUN rm -rf apps/web/.next/cache apps/web/.next/trace apps/web/tsconfig.tsbuildinfo

RUN npm prune --omit=dev --workspaces --include-workspace-root

# better-auth declares vitest as an optional peer, so npm treats it as a production dependency and
# prune keeps it along with vite and @vitest/mocker (~5 MB) even though nothing loads them at
# runtime. Re-check this line when better-auth drops that peer declaration.
RUN rm -rf node_modules/vitest node_modules/vite node_modules/@vitest/mocker

FROM base AS runner

WORKDIR /app/apps/web
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

# pg_dump refuses to dump a server whose major version is newer than its own, and jammy only ships
# client 14, so pull the client from the PostgreSQL project's own repository. Track the newest
# server we target (currently 18) — a newer client reads older servers fine, never the reverse.
# Used by the maintenance loop's backup job.
RUN install -d /usr/share/postgresql-common/pgdg \
  && curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc \
       -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc \
  && echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] http://apt.postgresql.org/pub/repos/apt jammy-pgdg main" \
       > /etc/apt/sources.list.d/pgdg.list

RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    postgresql-client-18 \
    dirmngr \
    gnupg \
    gnupg-l10n \
    gnupg-utils \
    gpg \
    gpg-agent \
    gpg-wks-client \
    gpg-wks-server \
    gpgconf \
    gpgsm \
    gpgv \
  && apt-get upgrade -y --no-install-recommends \
  && rm -rf /var/lib/apt/lists/*

COPY --from=builder --chown=pwuser:pwuser /app/node_modules /app/node_modules
COPY --from=builder --chown=pwuser:pwuser /app/apps/web /app/apps/web
COPY --from=builder --chown=pwuser:pwuser /app/packages/runner-protocol /app/packages/runner-protocol

# npm is only needed in the build stages. Its bundled dependencies are scanned even though the
# runtime never loads them, so omit the global installation from the final image.
RUN rm -rf /usr/lib/node_modules/npm /usr/bin/npm /usr/bin/npx

# Keep mutable runtime state out of the (root-owned) application code directory.
# GreenTest writes its instance-identity lockfile under <GREENTEST_RUNTIME_ROOT>/.greentest,
# so point that at a dedicated directory owned by the unprivileged runtime user.
ENV GREENTEST_RUNTIME_ROOT=/app/runtime
RUN mkdir -p /app/runtime && chown -R pwuser:pwuser /app/runtime

USER pwuser

EXPOSE 3000
CMD ["node", "/app/node_modules/next/dist/bin/next", "start", "--hostname", "0.0.0.0", "--port", "3000"]
