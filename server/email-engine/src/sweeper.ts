import { CATEGORY_PRIORITY } from './categories';
import type { Clock, EmailQueue, EmailStore, EngineLogger, SendLockProbe } from './ports';
import { transition } from './state-machine';

const MINUTE_MS = 60_000;
/** Give a fresh message's own enqueue time to land before treating it as orphaned. */
export const SWEEP_GRACE_MS = MINUTE_MS;
/** A send that has not moved for this long, with no lock held, belongs to a dead worker. */
export const STUCK_SENDING_MS = 10 * MINUTE_MS;
export const SWEEP_BATCH_SIZE = 100;

export interface SweepResult {
  /** QUEUED / DEFERRED messages that had no pending deliver job. */
  requeued: number;
  /** SENDING messages moved back to QUEUED. */
  recovered: number;
}

export interface OutboxSweeperDeps {
  store: EmailStore;
  queue: EmailQueue;
  lock: SendLockProbe;
  clock: Clock;
  logger: EngineLogger;
  batchSize?: number;
}

/**
 * The `email/sweep-outbox` job (every minute). Postgres is the source of truth, Redis only a
 * queue: a message whose job got lost (enqueue failed, Redis flushed, worker died) is enqueued
 * again. A recovered SENDING message may be sent twice in that crash window; its stable
 * Message-ID lets receivers drop the duplicate (at-least-once delivery).
 */
export function createOutboxSweeper(deps: OutboxSweeperDeps): () => Promise<SweepResult> {
  const { store, queue, lock, clock, logger, batchSize = SWEEP_BATCH_SIZE } = deps;

  return async function sweepOutbox() {
    const now = clock.now();
    let requeued = 0;
    let recovered = 0;

    for (const message of await store.findDue(now - SWEEP_GRACE_MS, batchSize)) {
      if (await queue.hasPendingDelivery(message.id)) continue;
      await queue.enqueueDeliver(message.id, { priority: CATEGORY_PRIORITY[message.category] });
      await store.appendEvent(
        message.id,
        { type: 'REQUEUED', detail: { from: message.status } },
        now,
      );
      requeued += 1;
    }

    for (const message of await store.findStuckSending(now - STUCK_SENDING_MS, batchSize)) {
      if (await lock.isHeld(message.id)) continue;
      const moved = await transition({ store, clock }, message.id, ['SENDING'], 'QUEUED', {
        detail: { reason: 'stuck-sending' },
        patch: { nextAttemptAt: now },
      });
      if (!moved) continue;
      await queue.enqueueDeliver(message.id, { priority: CATEGORY_PRIORITY[message.category] });
      recovered += 1;
    }

    if (requeued + recovered > 0) {
      logger.info({ requeued, recovered }, 'Outbox sweeper re-enqueued email deliveries');
    }
    return { requeued, recovered };
  };
}
