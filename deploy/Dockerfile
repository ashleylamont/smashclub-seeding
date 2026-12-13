# Build from the repository root:
#   docker build -f deploy/Dockerfile -t smashclub:latest .

FROM node:22.23.5-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb AS base
# Debian released security updates for these packages after the image was built.
RUN apt-get update \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends --only-upgrade \
        libpam-modules libpam-modules-bin libpam-runtime libpam0g libzstd1 zlib1g \
    && rm -rf /var/lib/apt/lists/*

FROM base AS workspace
RUN corepack enable
WORKDIR /repo
COPY .pnpmfile.cjs pnpm-workspace.yaml package.json pnpm-lock.yaml tsconfig.base.json ./
COPY patches ./patches
COPY packages ./packages
COPY apps ./apps
COPY tools ./tools
RUN pnpm install --frozen-lockfile

FROM workspace AS build
# Stamps the footer's build indicator. Vite statically replaces
# import.meta.env.VITE_BUILD_SHA at build time, so this must be set BEFORE the
# web build; left unset (a plain local `docker build`) the footer reads "dev".
ARG GIT_SHA=""
ENV VITE_BUILD_SHA=$GIT_SHA
# Inject deterministic debug IDs without any Sentry credentials. Keep private
# maps out of the deploy tree and final image, including the static web root.
RUN pnpm build:release && find apps/web/dist apps/server/dist -name '*.map' -delete
# Production node_modules for the server (workspace code is already bundled
# into dist/index.js; only real npm deps are external).
RUN pnpm --filter @smashclub/server deploy --prod --legacy /out/server

# The standalone rehearsal runs against a synthetic, in-memory database.
FROM workspace AS sandbox-build
ARG GIT_SHA=""
ENV VITE_BUILD_SHA=$GIT_SHA
RUN pnpm --filter @smashclub/web build \
    && pnpm --filter @smashclub/server deploy --legacy /out/sandbox

FROM base AS sandbox
WORKDIR /app
COPY --from=sandbox-build /out/sandbox ./
COPY --from=sandbox-build /repo/apps/web/dist ./web
COPY --from=sandbox-build /repo/packages/db/migrations ./migrations
ENV PORT=3310 \
    LOG_LEVEL=warn \
    WEB_DIST_DIR=/app/web \
    MIGRATIONS_DIR=/app/migrations
EXPOSE 3310
HEALTHCHECK --interval=10s --timeout=3s --start-period=30s \
    CMD ["node", "-e", "fetch('http://127.0.0.1:' + process.env.PORT + '/healthz').then(r => { if (!r.ok) process.exitCode = 1; }).catch(() => { process.exitCode = 1; });"]
USER node
CMD ["node", "--import", "tsx", "src/dev/sandboxServer.ts"]

FROM base
# The compiled server starts with node. Package installation happens at build time.
RUN rm -rf /usr/local/lib/node_modules/npm \
    && rm -f /usr/local/bin/npm /usr/local/bin/npx
ARG GIT_SHA=""
ENV NODE_ENV=production NEMESIS_BUILD_SHA=$GIT_SHA
WORKDIR /app
COPY --from=build /out/server/node_modules ./node_modules
COPY --from=build /out/server/package.json ./package.json
COPY --from=build /repo/apps/server/dist ./dist
COPY --from=build /repo/apps/web/dist ./web
COPY --from=build /repo/packages/db/migrations ./migrations
ENV PORT=3000 \
    WEB_DIST_DIR=/app/web \
    MIGRATIONS_DIR=/app/migrations
EXPOSE 3000
USER node
CMD ["node", "dist/index.js"]
