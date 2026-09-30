import type { JobsOptions, Queue } from 'bullmq';
import type { Redis } from 'ioredis';

import type {
  CalendarProvider,
  GoogleIdentityClient,
  GoogleOAuthClient,
} from '@scheduler/integrations';
import type { TokenCipher } from '@scheduler/shared/crypto';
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
  /** Where calendar-sync jobs go (the worker imports Google busy time). Defaults to `queues`. */
  calendarSyncQueue?: {
    readonly name: 'calendar-sync';
    add(name: string, data: unknown, opts?: JobsOptions): Promise<unknown>;
  };
  /** OAuth token encryption; defaults to the TOKEN_ENCRYPTION_* keyring. */
  tokenCipher?: TokenCipher;
  /** Google Calendar adapter; tests pass one backed by MSW. Defaults from CALENDAR_PROVIDER. */
  calendarProvider?: CalendarProvider;
  /** Google Calendar OAuth (connect); tests inject one with a local JWKS. */
  calendarOAuth?: GoogleOAuthClient;
  /** Wall clock (Phase 4: the slot engine takes `now` as input); tests pass `fixedClock(ms)`. Defaults to `systemClock`. */
  clock?: Clock;
}
