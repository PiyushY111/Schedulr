# API, worker and mailer image (AWS, 2026-10-23): one image, three containers plus the one-off
# migration step, each with its own command (infra/aws/docker-compose.yml). Build from the repo
# root:
#   docker build -f infra/docker/app.Dockerfile -t scheduler-app .
# The web app is a separate image: infra/docker/web.Dockerfile.

FROM node:22.23-alpine AS build
RUN corepack enable
WORKDIR /repo
# Package download depends only on the lockfile: this layer stays cached until dependencies
# change, so a code-only deploy skips downloading every package again. (package.json pins the
# pnpm version for Corepack.)
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN pnpm fetch
COPY . .
# Offline: everything comes from the store filled above. The install also runs `prisma generate`
# (@scheduler/db postinstall).
RUN pnpm install --offline --frozen-lockfile \
      --filter "@scheduler/api..." --filter "@scheduler/worker..." --filter "@scheduler/mailer..." \
 && pnpm --filter @scheduler/api --filter @scheduler/worker --filter @scheduler/mailer build
# The apps bundle the workspace packages (tsup noExternal), so at runtime they need only their
# dist/ and production npm dependencies. Reinstall without dev dependencies (TypeScript, Vitest,
# ESLint, tsup …). The Prisma CLI is a production dependency of @scheduler/db: the compose
# `migrate` service applies migrations with it. --ignore-scripts skips the `prisma generate`
# postinstall, which needs dev-only config; the generated client is already bundled into each
# dist/.
RUN find . -name node_modules -type d -prune -exec rm -rf {} + \
 && pnpm install --offline --frozen-lockfile --prod --ignore-scripts \
      --filter "@scheduler/api..." --filter "@scheduler/worker..." --filter "@scheduler/mailer..."

FROM node:22.23-alpine
ENV NODE_ENV=production
WORKDIR /repo
COPY --from=build --chown=node:node /repo /repo
USER node
WORKDIR /repo/apps/api
EXPOSE 3100
CMD ["node", "--enable-source-maps", "dist/server.js"]
