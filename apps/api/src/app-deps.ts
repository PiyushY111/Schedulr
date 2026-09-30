import type { Queue } from 'bullmq';
import type { Redis } from 'ioredis';

import type { GoogleIdentityClient } from '@scheduler/integrations';
import type { ApiEnv } from '@scheduler/shared/env';

import type { BackgroundTasks } from './lib/background';
import type { Clock } from './lib/clock';
import type { Database } from './lib/db';
import type { Logger } from './lib/logger';
import type { MediaPort } from './lib/media/media-port';
import type { Lifecycle } from './lib/shutdown';

/** Everything the Express app needs; injected so tests can pass stubs or real test containers. */
export interface AppDeps {
  env: ApiEnv;
  logger: Logger;
  prisma: Database;
  redis: Redis;
  /** Every queue (Bull Board lists them). */
  queues: readonly Queue[];
  /** Where auth emails are enqueued; the worker sends them. */
  emailQueue: Pick<Queue, 'name' | 'add'>;
  lifecycle: Lifecycle;
  /** Post-response work; injected by tests so they can await it. Defaults to a fresh runner. */
  background?: BackgroundTasks;
  /** Google OIDC client; tests inject one backed by a fake issuer. Defaults from GOOGLE_* env. */
  googleIdentity?: GoogleIdentityClient;
  /** Media storage; tests inject FakeMedia. Defaults from CLOUDINARY_* env. */
  media?: MediaPort;
  /** Wall clock (Phase 4: the slot engine takes `now` as input); tests pass `fixedClock(ms)`. Defaults to `systemClock`. */
  clock?: Clock;
}
