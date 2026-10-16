# Render free web service image (go-live plan, 2026-10-16): the API, worker and mailer in one
# service, started by infra/render/start.mjs. Build from the repo root:
#   docker build -f infra/docker/render.Dockerfile -t scheduler-render .
# The web app is a separate Render static site (render.yaml).

FROM node:22.23-alpine AS build
RUN corepack enable
WORKDIR /repo
COPY . .
# The workspace install also runs `prisma generate` (@scheduler/db postinstall). Dev dependencies
# stay: the Prisma CLI applies migrations at start (free services have no pre-deploy command).
RUN pnpm install --frozen-lockfile \
      --filter "@scheduler/api..." --filter "@scheduler/worker..." --filter "@scheduler/mailer..." \
 && pnpm --filter @scheduler/api --filter @scheduler/worker --filter @scheduler/mailer build

FROM node:22.23-alpine
RUN corepack enable
ENV NODE_ENV=production
WORKDIR /repo
COPY --from=build --chown=node:node /repo /repo
USER node
EXPOSE 10000
CMD ["node", "infra/render/start.mjs"]
