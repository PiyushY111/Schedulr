/**
 * Dev CLI (Phase 5 M5): writes a made-up booking to the owner's destination calendar through the
 * real calendar-write queue, waits for the worker, and prints the event and Meet links.
 *   pnpm --filter @scheduler/worker dev:fake-booking --start "2026-10-06T10:00" --tz Asia/Kolkata --meet
 * Needs the worker running. Versions are remembered in Redis so --reschedule bumps them.
 */
import { randomUUID } from 'node:crypto';

import { QueueEvents } from 'bullmq';

import {
  createQueue,
  createRedisConnection,
  enqueueCalendarCancel,
  enqueueCalendarUpsert,
  QUEUE_PREFIX,
  QueueName,
} from '@scheduler/jobs';
import { loadEnv, workerEnvSchema } from '@scheduler/shared/env';

import { createDatabase } from '../lib/db';

import { assertNotProduction, CliUsageError, parseFakeBookingArgs } from './fake-booking-args';

const WAIT_MS = 60_000;
const versionKey = (bookingId: string) => `dev:fake-booking:${bookingId}:version`;

async function main(): Promise<void> {
  const env = loadEnv(workerEnvSchema);
  assertNotProduction(env.NODE_ENV);
  const command = parseFakeBookingArgs(process.argv.slice(2));
  const prisma = createDatabase(env);
  const redis = createRedisConnection(env.REDIS_URL, 'producer', 'fake-booking-cli');
  const queue = createQueue(QueueName.CALENDAR_WRITE, redis);
  const events = new QueueEvents(QueueName.CALENDAR_WRITE, {
    connection: redis.duplicate(),
    prefix: QUEUE_PREFIX,
  });
  try {
    const owner = await prisma.user.findFirst({
      where: { role: 'OWNER' },
      select: { id: true, name: true },
    });
    if (owner === null) throw new CliUsageError('No owner yet: sign up first');
    const bookingId = command.bookingId ?? randomUUID();
    const version = await redis.incr(versionKey(bookingId));
    const target = queue as unknown as { readonly name: 'calendar-write'; add: typeof queue.add };

    if (command.action === 'cancel') {
      await enqueueCalendarCancel(target, { bookingId, version, userId: owner.id });
    } else {
      await enqueueCalendarUpsert(target, {
        bookingId,
        version,
        userId: owner.id,
        event: {
          summary: `Fake booking with ${command.attendee}`,
          description: `Created by dev:fake-booking (booking ${bookingId}, version ${String(version)}).`,
          start: command.start,
          end: command.end,
          timeZone: command.timeZone,
          attendees: [{ email: command.attendee }],
          location: command.meet ? null : 'Phone call',
          conference: command.meet ? 'google_meet' : null,
        },
      });
    }
    const jobId = `cw_${bookingId}_v${String(version)}_${command.action === 'cancel' ? 'cancel' : 'upsert'}`;
    const job = await queue.getJob(jobId);
    if (job === undefined) throw new Error(`Job ${jobId} was not queued`);
    const result: unknown = await job.waitUntilFinished(events, WAIT_MS);
    process.stdout.write(`${JSON.stringify({ bookingId, version, result }, null, 2)}\n`);
    if (command.action === 'upsert' && command.meet) {
      process.stdout.write(
        'The Meet link may take a few seconds; the worker logs it (ensure-meet-link).\n',
      );
    }
  } finally {
    await events.close();
    await queue.close();
    await redis.quit();
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
