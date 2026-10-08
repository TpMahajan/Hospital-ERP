# Build context: REPOSITORY ROOT   (docker build -f Backend/Dockerfile .)
#
# Multi-stage: dependencies are installed with the full lockfile (npm ci → reproducible), then only
# production deps + sources are copied into a minimal runtime image that runs as the non-root `node`
# user. No secrets are baked in: configuration arrives as environment variables at run time.
ARG NODE_VERSION=24

FROM node:${NODE_VERSION}-alpine AS build
WORKDIR /repo
# All workspace manifests are needed so npm can validate the lockfile; only API deps are installed.
COPY package.json package-lock.json ./
COPY Backend/package.json Backend/
COPY Frontend/Web/package.json Frontend/Web/
COPY packages/shared/package.json packages/shared/
RUN npm ci --omit=dev --ignore-scripts -w Backend -w packages/shared --include-workspace-root=false
COPY packages/shared packages/shared
COPY Backend Backend

FROM node:${NODE_VERSION}-alpine AS runtime
ENV NODE_ENV=production \
    PORT=4000 \
    HOST=0.0.0.0
# The runtime only needs `node`. Package managers add attack surface (and their bundled
# dependencies show up in image scans), so remove them.
RUN rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx \
           /usr/local/bin/corepack /opt/yarn* /usr/local/bin/yarn /usr/local/bin/yarnpkg
WORKDIR /app
# Same layout as the repo so the workspace symlink node_modules/@hospital-erp/shared keeps working.
COPY --from=build --chown=node:node /repo/node_modules ./node_modules
COPY --from=build --chown=node:node /repo/packages ./packages
COPY --from=build --chown=node:node /repo/Backend ./Backend
COPY --chown=node:node package.json ./package.json
USER node
WORKDIR /app/Backend
EXPOSE 4000
# Liveness only (never touches dependencies): an unhealthy Mongo must not restart healthy API tasks.
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# `node` as PID 1 receives SIGTERM directly → graceful shutdown (no shell wrapper in between).
CMD ["node", "src/server.js"]
