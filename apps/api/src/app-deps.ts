import type { Queue } from 'bullmq';
import type { Redis } from 'ioredis';

import type { ApiEnv } from '@scheduler/shared/env';

import type { Database } from './lib/db';
import type { Logger } from './lib/logger';
import type { Lifecycle } from './lib/shutdown';

/** Everything the Express app needs; injected so tests can pass stubs or real test containers. */
export interface AppDeps {
  env: ApiEnv;
  logger: Logger;
  prisma: Database;
  redis: Redis;
  queues: readonly Queue[];
  lifecycle: Lifecycle;
}
