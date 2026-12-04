# syntax=docker/dockerfile:1
# GhostRelay web (Next.js 16, standalone output). Build context is the REPOSITORY ROOT:
#   docker build -f infra/docker/web.Dockerfile -t ghostrelay-web .
# Versions: node 26.14.0 (Docker Hub tags checked 2026-12-03), pnpm 11.18.0 (package.json "packageManager").

FROM node:26.14.0-slim AS build
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=1 NEXT_TELEMETRY_DISABLED=1 GR_BUILD_STANDALONE=1
RUN npm install --global pnpm@11.18.0
WORKDIR /repo

# 1. Dependency manifests first so the install layer is cached until a manifest changes.
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json turbo.json ./
COPY apps/web/package.json apps/web/
COPY services/api/package.json services/api/
COPY packages/blackout/package.json packages/blackout/
COPY packages/config/package.json packages/config/
COPY packages/contracts/package.json packages/contracts/
COPY packages/domain/package.json packages/domain/
COPY packages/fieldops/package.json packages/fieldops/
COPY packages/flowengine/package.json packages/flowengine/
COPY packages/kernel/package.json packages/kernel/
COPY packages/knowledge/package.json packages/knowledge/
COPY packages/mind/package.json packages/mind/
COPY packages/relaynet/package.json packages/relaynet/
COPY packages/timemachine/package.json packages/timemachine/
COPY packages/trust/package.json packages/trust/
COPY packages/trustvault/package.json packages/trustvault/
COPY packages/twin-assets/package.json packages/twin-assets/
COPY packages/twinforge/package.json packages/twinforge/
RUN --mount=type=cache,target=/pnpm/store pnpm install --frozen-lockfile --filter "@ghostrelay/web..."

# 2. Sources, then build the web app and the workspace packages it depends on.
COPY packages ./packages
COPY apps/web ./apps/web
RUN pnpm --filter "@ghostrelay/web..." build

# 3. Runtime image: only the traced standalone output.
FROM node:26.14.0-slim AS runtime
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=build --chown=node:node /repo/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=node:node /repo/apps/web/public ./apps/web/public
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=4s --start-period=20s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "apps/web/server.js"]
