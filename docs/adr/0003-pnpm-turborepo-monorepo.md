# 0003. pnpm + Turborepo monorepo; internal packages consumed as TypeScript source

- Status: Accepted
- Date: 2026-09-29

## Context

The system has several deployables (`apps/web`, `apps/api`, `apps/worker`, `apps/mailer`,
and a planned embed script) that share Zod schemas, types, the env loader, job contracts, and the Prisma client.
One strict TypeScript codebase with shared types is a build-plan requirement, and a fresh clone must
be running in under five minutes.

## Decision

- Use pnpm workspaces (`pnpm-workspace.yaml` includes `apps/*`, `packages/*` and `e2e`; they started as
  `client/*`, `server/*` and `shared/*` and moved on 2026-10-16) with the
  `@scheduler/*` scope and `workspace:*` dependencies.
- Use Turborepo (`turbo.json`) to run `build`, `lint`, `typecheck`, `test`, and `test:coverage`
  with `dependsOn: ["^build"]` and caching; `dev` is uncached and persistent.
- Internal packages have no compile step. Their `package.json` `exports` point at TypeScript source,
  for example `@scheduler/shared` exports `./src/index.ts` and `./src/env/index.ts`, and
  `@scheduler/jobs`, `@scheduler/scheduling`, and `@scheduler/ui` export `./src/index.ts`.
- The one package with a `build` script is `@scheduler/db`, which runs `prisma generate` to produce
  the client; it does not compile TypeScript.
- Apps consume the source directly: `tsx watch` in dev for api and worker, Vite for web, and `tsup`
  for production builds with `noExternal: [/^@scheduler\//]` so workspace packages are bundled.
- Boundaries are enforced by dependency-cruiser: packages never import apps, and apps never import
  other apps.

## Alternatives considered

- **Built internal packages** (`tsc` to `dist` with project references): slower dev loop, stale
  build output, and more config, with little benefit for private packages.
- **Nx**: more features than needed and a heavier mental model.
- **Polyrepo**: shared types would need publishing and version coordination.

## Consequences

- Edits in a package are visible immediately in every app, with no rebuild or watch step.
- Every consumer must be able to compile TypeScript (tsx, Vite, Vitest, tsup), and bundlers must be
  told to bundle `@scheduler/*` rather than treat them as external.
- Packages cannot be published as-is to npm; that is acceptable because they are private.
