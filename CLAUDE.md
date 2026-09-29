# CLAUDE.md — Scheduler app

App-specific guidance for this monorepo. `.claude/CLAUDE.md` covers the Claude Code plugin tooling;
this file covers the product code.

## Ground rules

- **Never commit or push.** Leave all changes uncommitted for the owner to review.
- Build phases in order from [docs/BUILD_PLAN.md](docs/BUILD_PLAN.md); per-phase milestone plans live
  in `.claude/implementation-plan/phase-N/`.
- Test first (RED → GREEN → REFACTOR) for anything with logic.

## Commands

```bash
pnpm bootstrap            # first run: .env, dev services, migrate, seed
pnpm dev                  # web :5173, API :3100, worker
pnpm lint && pnpm typecheck && pnpm depcruise && pnpm format:check
pnpm test                 # needs Docker (Testcontainers)
pnpm --filter @scheduler/api test -- src/modules/health   # one package / path
pnpm db:migrate:create    # new Prisma migration (edit SQL before applying if needed)
```

## Structure rules

- API modules live in `apps/api/src/modules/<feature>/`: routes → controller (thin) → service
  (logic) → repository. **Repositories are the only Prisma callers.**
- Apps depend on packages, never on other apps; packages never depend on apps.
- `packages/scheduling` is pure — no I/O, no Prisma, no network, no `process.env`.
- Env is read only through `packages/shared` (`loadEnv` + a Zod schema); add new vars to the schema
  and `.env.example`.
- Queue names, payload schemas and `createQueue`/`enqueue` live in `packages/jobs`; the worker and
  API both import from there.
- Errors: throw the typed `AppError` family (`apps/api/src/lib/errors.ts`); responses use the
  envelope from `packages/shared` (`{ success, data | error }`).
- Times: `timestamptz` in UTC; IANA zones stored separately (see `docs/adr/0002`).
- Dependency-cruiser (`.dependency-cruiser.cjs`) enforces the boundary rules in CI.

## Testing conventions

- Vitest everywhere; Supertest for HTTP; React Testing Library for web.
- Tests sit in `__tests__/` next to the code, Arrange-Act-Assert, behaviour-named.
- Integration tests get Postgres/Redis from `@scheduler/testing` (`inject('databaseUrl')`,
  `inject('redisUrl')`); never point tests at the dev database.
- Coverage threshold: 80% for `packages/shared`, `packages/jobs`, `apps/api`, `apps/worker`.
