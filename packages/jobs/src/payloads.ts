import { z } from 'zod';

import type { QueueName } from './names';

const MAX_DEAD_LETTER_AGE_DAYS = 365;
const MAX_SESSION_RETENTION_DAYS = 365;

/** Payload schema for every job, per queue. Queues without jobs yet stay empty until their phase. */
export const jobPayloadSchemas = {
  email: {},
  reminders: {},
  'calendar-sync': {},
  'calendar-write': {},
  maintenance: {
    heartbeat: z.strictObject({}),
    'purge-dead-letters': z.strictObject({
      olderThanDays: z.int().min(1).max(MAX_DEAD_LETTER_AGE_DAYS),
    }),
    /** Deletes sessions that expired or were revoked more than `olderThanDays` ago. */
    'purge-expired-sessions': z.strictObject({
      olderThanDays: z.int().min(1).max(MAX_SESSION_RETENTION_DAYS),
    }),
  },
} as const satisfies Record<QueueName, Record<string, z.ZodType>>;

type Schemas = typeof jobPayloadSchemas;

export type JobName<Q extends QueueName> = keyof Schemas[Q] & string;

export type JobPayload<Q extends QueueName, J extends JobName<Q>> = Schemas[Q][J] extends z.ZodType
  ? z.infer<Schemas[Q][J]>
  : never;

/** Thrown for payloads that can never succeed; the worker turns it into a BullMQ UnrecoverableError. */
export class JobPayloadError extends Error {
  override readonly name = 'JobPayloadError';

  constructor(
    readonly queue: QueueName,
    readonly jobName: string,
    detail: string,
  ) {
    super(`Invalid payload for ${queue}/${jobName}: ${detail}`);
  }
}

export function parseJobPayload<Q extends QueueName, J extends JobName<Q>>(
  queue: Q,
  jobName: J,
  data: unknown,
): JobPayload<Q, J> {
  const schemas: Readonly<Record<string, z.ZodType | undefined>> = jobPayloadSchemas[queue];
  const schema = schemas[jobName];
  if (schema === undefined) {
    throw new JobPayloadError(queue, jobName, `Unknown job ${queue}/${jobName}`);
  }
  const result = schema.safeParse(data);
  if (!result.success) {
    throw new JobPayloadError(queue, jobName, z.prettifyError(result.error));
  }
  return result.data as JobPayload<Q, J>;
}
