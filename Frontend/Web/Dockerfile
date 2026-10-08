# Build context: REPOSITORY ROOT   (docker build -f Frontend/Web/Dockerfile .)
#
# Stage 1 builds the static SPA; stage 2 serves it with unprivileged nginx, which also reverse-proxies
# /api and /socket.io to the API so the browser sees ONE origin (HttpOnly SameSite=Strict cookies work,
# no CORS needed). The API location is a RUNTIME variable (API_UPSTREAM), not baked into the image.
ARG NODE_VERSION=24

FROM node:${NODE_VERSION}-alpine AS build
WORKDIR /repo
COPY package.json package-lock.json ./
COPY Frontend/Web/package.json Frontend/Web/
COPY Backend/package.json Backend/
COPY packages/shared/package.json packages/shared/
RUN npm ci --ignore-scripts -w Frontend/Web -w packages/shared --include-workspace-root=false
COPY packages/shared packages/shared
COPY Frontend/Web Frontend/Web
# Only non-secret, public values may be passed at build time (everything in a bundle is public).
ARG VITE_API_BASE_URL=""
ENV VITE_API_BASE_URL=${VITE_API_BASE_URL}
RUN npm run build -w Frontend/Web

FROM nginxinc/nginx-unprivileged:1.29-alpine AS runtime
# Apply OS security patches published since the base image was built, then drop back to the
# unprivileged user the image is designed to run as.
USER root
RUN apk upgrade --no-cache
USER 101
ENV API_UPSTREAM=http://api:4000
COPY infrastructure/docker/nginx.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /repo/Frontend/Web/dist /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1
