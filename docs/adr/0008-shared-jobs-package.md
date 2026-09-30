# 0008. `server/jobs` for shared queue contracts

- Status: Accepted
- Date: 2026-09-29

## Context

Producers and consumers of background jobs live in different apps: `server/api` (and later
`server/mailer`) enqueue jobs, and `server/worker` processes them. Both sides must agree on queue names,
job names, payload shapes, Redis key prefix, and default retry options. dependency-cruiser forbids
apps from importing other apps (`apps-not-import-apps`: "Apps share code only through packages"),
so the worker cannot export these contracts to the API. Where this code lives was open decision D2
in the Phase 1 plan.

## Decision

Create `@scheduler/jobs` (`server/jobs`) as the single home for queue contracts:

- `names.ts`: the `QueueName` registry (`email`, `reminders`, `calendar-sync`, `calendar-write`,
  `maintenance`) and `QUEUE_NAMES`.
- `payloads.ts`: `jobPayloadSchemas`, Zod schemas per queue and job name (currently
  `maintenance/heartbeat` and `maintenance/purge-dead-letters`), the `JobName` and `JobPayload`
  types, `parseJobPayload()`, and `JobPayloadError`.
- `defaults.ts`: `QUEUE_PREFIX = 'scheduler'` and `defaultJobOptions` (5 attempts, exponential
  backoff from 1 s, completed jobs kept 1 day or 1000, failed jobs kept 7 days).
- `create-queue.ts`: `createQueue()` and `enqueue()`, which validates the payload before `add()`.
- `connection.ts`: `createRedisConnection(url, role)`; `worker` connections set
  `maxRetriesPerRequest: null`, while `producer` connections fail fast (`maxRetriesPerRequest: 1`,
  no offline queue). Connections are lazy.

The worker validates each job again with `parseJobPayload()` before running its processor.

## Alternatives considered

- **Put contracts in `shared/shared`**: would pull BullMQ and ioredis into a package also used by
  the browser app.
- **Duplicate names and schemas in each app**: drifts silently; a typo becomes a job nobody consumes.
- **Let the API import from `server/worker`**: violates the app boundary rule and couples deploys.

## Consequences

- Queue names and payload types are checked at compile time on both sides, and payloads are
  validated at runtime on enqueue and on processing.
- Adding a job means adding its schema to `jobPayloadSchemas` first; unknown jobs are rejected.
- The package depends on `bullmq`, `ioredis`, and `zod`, so only Node apps should import it.
