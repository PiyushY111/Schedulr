import { describe, expect, it } from 'vitest';

import { buildEmailMessage } from '@scheduler/testing';

import { createSendLockProbe, sendLockKey } from '../queue';
import { createOutboxSweeper, STUCK_SENDING_MS, SWEEP_GRACE_MS } from '../sweeper';

import { useHarness } from './harness';

const NOW = Date.UTC(2026, 9, 4, 10);
const h = useHarness();

const sweeper = (batchSize?: number) =>
  createOutboxSweeper({
    store: h.store,
    queue: h.queue,
    lock: createSendLockProbe(h.redis),
    clock: { now: () => NOW },
    logger: h.logger,
    ...(batchSize === undefined ? {} : { batchSize }),
  });

const create = (
  status: 'QUEUED' | 'SENDING' | 'DEFERRED',
  at: number,
  category = 'TRANSACTIONAL' as const,
) =>
  h.prisma.emailMessage.create({
    data: buildEmailMessage({
      status,
      category,
      nextAttemptAt: new Date(at),
      updatedAt: new Date(at),
    }),
  });

const jobOf = (id: string) => h.bullQueue.getJob(`deliver_${id}`);

describe('outbox sweeper', () => {
  it('re-enqueues an orphaned QUEUED message older than the grace period', async () => {
    const orphan = await create('QUEUED', NOW - SWEEP_GRACE_MS - 1);
    const fresh = await create('QUEUED', NOW - 1_000);

    expect(await sweeper()()).toEqual({ requeued: 1, recovered: 0 });
    expect(await jobOf(orphan.id)).toBeDefined();
    expect(await jobOf(fresh.id)).toBeUndefined();
    expect(h.logger.info).toHaveBeenCalledOnce();
  });

  it('re-enqueues a due DEFERRED message that lost its delayed job', async () => {
    const deferred = await create('DEFERRED', NOW - 5 * 60_000);

    await sweeper()();

    const events = await h.prisma.emailEvent.findMany({ where: { messageId: deferred.id } });
    expect(await jobOf(deferred.id)).toBeDefined();
    expect(events).toMatchObject([{ type: 'REQUEUED', detail: { from: 'DEFERRED' } }]);
  });

  it('leaves a message alone while its deliver job is pending', async () => {
    const queued = await create('QUEUED', NOW - 5 * 60_000);
    await h.queue.enqueueDeliver(queued.id, { priority: 2, delayMs: 60_000 });

    expect(await sweeper()()).toEqual({ requeued: 0, recovered: 0 });
    expect(h.logger.info).not.toHaveBeenCalled();
  });

  it('requeues a stuck SENDING message without a lock', async () => {
    const stuck = await create('SENDING', NOW - STUCK_SENDING_MS - 1);

    expect(await sweeper()()).toEqual({ requeued: 0, recovered: 1 });

    const message = await h.prisma.emailMessage.findUniqueOrThrow({
      where: { id: stuck.id },
      include: { events: true },
    });
    expect(message.status).toBe('QUEUED');
    expect(message.events).toMatchObject([
      { type: 'REQUEUED', detail: { reason: 'stuck-sending' } },
    ]);
    expect(await jobOf(stuck.id)).toBeDefined();
  });

  it('ignores a stuck-looking SENDING message whose send lock is still held', async () => {
    const sending = await create('SENDING', NOW - STUCK_SENDING_MS - 1);
    await h.redis.set(sendLockKey(sending.id), 'worker-1', 'PX', 60_000);

    expect(await sweeper()()).toEqual({ requeued: 0, recovered: 0 });
    expect(
      (await h.prisma.emailMessage.findUniqueOrThrow({ where: { id: sending.id } })).status,
    ).toBe('SENDING');
  });

  it('works in batches', async () => {
    await Promise.all([1, 2, 3].map((n) => create('QUEUED', NOW - SWEEP_GRACE_MS - n)));

    expect(await sweeper(2)()).toEqual({ requeued: 2, recovered: 0 });
  });

  it('gives a recovered reminder its category priority', async () => {
    const reminder = await create(
      'QUEUED',
      NOW - SWEEP_GRACE_MS - 1,
      'REMINDER' as 'TRANSACTIONAL',
    );

    await sweeper()();

    expect((await jobOf(reminder.id))?.opts.priority).toBe(3);
  });
});
