# server/mailer image (Phase 7 D6: a minimal mailer host ahead of Phase 8's production images).
# Build from the repo root: docker build -f infra/docker/mailer.Dockerfile -t scheduler-mailer .
# Runs the mailer (`node dist/main.js`) and the operator CLI (`node dist/cli.js domain:check …`).

FROM node:22.23-alpine AS build
RUN corepack enable
WORKDIR /repo
COPY . .
# The workspace install also runs `prisma generate` (@scheduler/db postinstall).
RUN pnpm install --frozen-lockfile --filter "@scheduler/mailer..." \
 && pnpm --filter @scheduler/mailer build \
 && pnpm prune --prod --config.ignore-scripts=true

FROM node:22.23-alpine
ENV NODE_ENV=production
WORKDIR /repo
COPY --from=build --chown=node:node /repo /repo
WORKDIR /repo/server/mailer
USER node
# 2525: the bounce listener inside the container (published as host port 25).
EXPOSE 2525
CMD ["node", "--enable-source-maps", "dist/main.js"]
