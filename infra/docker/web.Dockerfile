# Web image (AWS, 2026-10-23): the web app and the embed script, built once, served by Caddy with
# infra/aws/Caddyfile (HTTPS, both sites, the /api proxy). Build from the repo root:
#   docker build -f infra/docker/web.Dockerfile -t scheduler-web .
# Vite inlines these values at build time, so they are build arguments, not runtime settings.

FROM node:22.23-alpine AS build
RUN corepack enable
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN pnpm fetch
COPY . .
ARG VITE_OPERATOR_NAME=""
ARG VITE_CONTACT_EMAIL=""
ENV VITE_API_URL=/api/v1 \
    VITE_OPERATOR_NAME=${VITE_OPERATOR_NAME} \
    VITE_CONTACT_EMAIL=${VITE_CONTACT_EMAIL} \
    # Phase 12 M3/M4: the embed script checks booking links against the main site and frames the
    # embed site; M5: the Share & embed panel previews the embed site (CSP frame-src allows it).
    EMBED_APP_ORIGIN=https://schedulr.piyushydv.com \
    EMBED_FRAME_ORIGIN=https://embed.schedulr.piyushydv.com \
    VITE_EMBED_ORIGIN=https://embed.schedulr.piyushydv.com
RUN pnpm install --offline --frozen-lockfile --filter "@scheduler/web..." --filter "@scheduler/embed..." \
 && pnpm --filter @scheduler/web build \
 && pnpm --filter @scheduler/embed build \
 && mkdir -p apps/web/dist/embed && cp -R apps/embed/dist/. apps/web/dist/embed/

FROM caddy:2.10.2-alpine
COPY infra/aws/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /repo/apps/web/dist /srv/web
