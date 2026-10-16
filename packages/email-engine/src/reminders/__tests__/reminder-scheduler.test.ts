import { Queue } from 'bullmq';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { QUEUE_PREFIX, QueueName } from '@scheduler/jobs';
import type { RemindersQueueLike } from '@scheduler/jobs';
import { createBooking, createEventType, createOwner } from '@scheduler/testing';

import { useHarness } from '../../__tests__/harness';
import { createReminderQueue } from '../../queue';
import { createPrismaReminderStore } from '../../store/prisma-reminder-store';
import { createReminderScheduler } from '../reminder-scheduler';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const h = useHarness();
let queue: Queue;
let now: number;
let hostId: string;
let eventTypeId: string;

beforeAll(() => {
  queue = new Queue(QueueName.REMINDERS, { connection: h.redis, prefix: QUEUE_PREFIX });
});

afterAll(async () => {
  await queue.close();
});

beforeEach(async () => {
  now = Date.UTC(2026, 9, 4, 10);
  const { user } = await createOwner(h.prisma);
  hostId = user.id;
  ({ id: eventTypeId } = await createEventType(h.prisma, hostId));
});

const scheduler = () =>
  createReminderScheduler({
    store: createPrismaReminderStore(h.prisma),
    queue: createReminderQueue(queue as unknown as RemindersQueueLike),
    clock: { now: () => now },
    logger: h.logger,
  });

let slot = 0;
const book = (startUtc: number, status: 'CONFIRMED' | 'CANCELLED' = 'CONFIRMED') => {
  slot += 1;
  return createBooking(
    h.prisma,
    { hostId, eventTypeId },
    {
      startUtc: new Date(startUtc + slot * 60 * MINUTE),
      status,
      ...(status === 'CANCELLED' ? { cancelledAt: new Date(now), cancelledBy: 'owner' } : {}),
    },
  );
};

const rows = (bookingId?: string) =>
  h.prisma.scheduledJob.findMany({
    where: bookingId === undefined ? {} : { bookingId },
    orderBy: { runAt: 'asc' },
  });
const delayedIds = async () => (await queue.getDelayed()).map((job) => job.id).sort();

describe('reminder scheduler', () => {
  it('schedule: one delayed job and one row per reminder; twice is a no-op', async () => {
    const booking = await book(now + 48 * HOUR);

    await scheduler().schedule(booking.id);
    await scheduler().schedule(booking.id);

    const stored = await rows(booking.id);
    expect(stored).toHaveLength(4);
    expect(stored.every((row) => row.status === 'SCHEDULED')).toBe(true);
    expect(await delayedIds()).toEqual(stored.map((row) => row.jobId).sort());
    const job = await queue.getJob(stored[0]?.jobId ?? '');
    expect(job?.opts.delay).toBe((stored[0]?.runAt.getTime() ?? 0) - now);
    expect(job?.data).toMatchObject({
      bookingId: booking.id,
      startUtcMs: booking.startUtc.getTime(),
    });
  });

  it('reschedule: old jobs gone and rows CANCELLED; the new booking gets new jobs and delays', async () => {
    const old = await book(now + 48 * HOUR);
    const moved = await book(now + 72 * HOUR);
    await scheduler().schedule(old.id);

    await scheduler().reschedule(old.id, moved.id);

    expect((await rows(old.id)).map((row) => row.status)).toEqual([
      'CANCELLED',
      'CANCELLED',
      'CANCELLED',
      'CANCELLED',
    ]);
    const fresh = await rows(moved.id);
    expect(await delayedIds()).toEqual(fresh.map((row) => row.jobId).sort());
    expect(fresh.every((row) => row.jobId.endsWith(String(moved.startUtc.getTime())))).toBe(true);
  });

  it('cancel: jobs gone, rows CANCELLED', async () => {
    const booking = await book(now + 48 * HOUR);
    await scheduler().schedule(booking.id);

    expect(await scheduler().cancel(booking.id)).toBe(4);

    expect(await delayedIds()).toEqual([]);
    expect((await rows(booking.id)).every((row) => row.status === 'CANCELLED')).toBe(true);
  });

  it('a cancelled booking gets no reminders; a missing one is ignored', async () => {
    const cancelled = await book(now + 48 * HOUR, 'CANCELLED');

    expect(await scheduler().schedule(cancelled.id)).toBe(0);
    expect(await scheduler().schedule('00000000-0000-4000-8000-000000000000')).toBe(0);
  });

  it('recovery after FLUSHALL: future jobs restored with their delays, 10-min-late sent now, 2-h-late MISSED', async () => {
    const future = await Promise.all(
      Array.from({ length: 10 }, (_, i) => book(now + (48 + i * 3) * HOUR)),
    );
    for (const booking of future) await scheduler().schedule(booking.id);
    const late = await book(now + 2 * HOUR);
    await scheduler().schedule(late.id);
    await h.redis.flushall();
    // Time passes: `late`'s 1 h reminders are now 10 min overdue; a stale row is 2 h overdue.
    now = late.startUtc.getTime() - 50 * MINUTE;
    const stale = await book(now - 10 * HOUR, 'CANCELLED');
    await h.prisma.scheduledJob.create({
      data: {
        bookingId: stale.id,
        jobId: 'rem_stale',
        type: 'REMINDER_INVITEE',
        offsetMinutes: 60,
        runAt: new Date(now - 2 * HOUR),
      },
    });

    const result = await scheduler().recover();

    expect(result).toEqual({ restored: 42, missed: 1, created: 0 });
    const lateJob = (await queue.getJobs(['delayed', 'waiting', 'prioritized'])).find((job) =>
      job.id?.startsWith(`rem_${late.id}_invitee_60`),
    );
    expect(lateJob?.opts.delay).toBe(0);
    const someFuture = await rows(future[0]?.id);
    const restored = await queue.getJob(someFuture[0]?.jobId ?? '');
    expect(
      Math.abs((restored?.opts.delay ?? 0) - ((someFuture[0]?.runAt.getTime() ?? 0) - now)),
    ).toBeLessThanOrEqual(1000);
    expect(
      (await h.prisma.scheduledJob.findUniqueOrThrow({ where: { jobId: 'rem_stale' } })).status,
    ).toBe('MISSED');
  });

  it('recovery creates rows and jobs for an upcoming booking that has none', async () => {
    const booking = await book(now + 48 * HOUR);

    expect(await scheduler().recover()).toEqual({ restored: 0, missed: 0, created: 4 });
    expect(await rows(booking.id)).toHaveLength(4);
  });

  it('recovery drops a row whose booking moved since', async () => {
    const booking = await book(now + 48 * HOUR);
    await scheduler().schedule(booking.id);
    await h.redis.flushall();
    await h.prisma.booking.update({ where: { id: booking.id }, data: { status: 'RESCHEDULED' } });

    const result = await scheduler().recover();

    expect(result.restored).toBe(0);
    expect((await rows(booking.id)).every((row) => row.status === 'CANCELLED')).toBe(true);
  });
});
