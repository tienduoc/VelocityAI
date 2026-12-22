# syntax=docker/dockerfile:1
# Image for running Velocity on your own server (see docs/self-host.md).
# The same image runs the web app and, with another command, database migrations.

FROM node:22-bookworm-slim AS base
ENV NEXT_TELEMETRY_DISABLED=1
RUN corepack enable && corepack prepare pnpm@10.34.10 --activate
WORKDIR /app

FROM base AS build
COPY . .
RUN pnpm install --frozen-lockfile --ignore-scripts

# NEXT_PUBLIC_* values are baked into the browser bundle at build time, so they
# are build arguments (docker compose passes them from deploy/.env).
ARG NEXT_PUBLIC_APP_URL=http://localhost:3000
ARG NEXT_PUBLIC_GITHUB_APP_NAME=
ARG NEXT_PUBLIC_API_URL=/api/trpc
ENV NEXT_PUBLIC_APP_URL=$NEXT_PUBLIC_APP_URL \
    NEXT_PUBLIC_GITHUB_APP_NAME=$NEXT_PUBLIC_GITHUB_APP_NAME \
    NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL

# Build-only placeholders: real secrets come from the runtime environment and
# never end up in the image.
RUN CI=true SKIP_ENV_VALIDATION=true \
    BETTER_AUTH_SECRET=build-only-placeholder-not-a-real-secret \
    pnpm --filter @shipflow/web build

FROM base AS runtime
ENV NODE_ENV=production \
    PORT=3000 \
    HOSTNAME=0.0.0.0
# The whole built workspace is kept (dev dependencies included) so the same
# image can also run `drizzle-kit migrate` for the migrate service.
COPY --from=build --chown=node:node /app /app
# The running app needs only node. Removing the package managers that ship with
# the base image (npm, corepack, yarn) keeps their bundled dependencies, and
# their known vulnerabilities, out of the image.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-v* \
      /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
      /usr/local/bin/pnpm /usr/local/bin/pnpx /usr/local/bin/yarn /usr/local/bin/yarnpkg \
      /root/.cache/node
USER node
WORKDIR /app/apps/web
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "start.mjs"]
