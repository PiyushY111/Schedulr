import type { Job } from 'bullmq';

import type { JobProcessor, WorkerContext } from '../worker-factory';

import { fanOut, UnknownDomainEventError } from './booking-effects/fan-out';
import type { EffectSinks } from './booking-effects/fan-out';
import type { BookingEffectsRepository, OutboxRow } from './booking-effects/repository';

const BATCH = 100;
/** One run drains at most this many batches, then yields to the next nudge or tick. */
const MAX_BATCHES = 10;

export interface OutboxRelayDeps {
  repository: BookingEffectsRepository;
  sinks: EffectSinks;
}

/** One outbox row: fan out, or skip for good when it can never succeed. */
export function createRowHandler(
  { repository, sinks }: OutboxRelayDeps,
  logger: WorkerContext['logger'],
) {
  return async (row: OutboxRow): Promise<void> => {
    const view = await repository.load(row.aggregateId);
    if (view === null) {
      logger.warn(
        { eventId: row.id, type: row.type },
        'Domain event for a missing booking: skipped',
      );
      return;
    }
    try {
      await fanOut(row, view, sinks, (bookingId) => repository.load(bookingId));
    } catch (error) {
      if (!(error instanceof UnknownDomainEventError)) throw error;
      logger.error(
        { eventId: row.id, type: row.type, err: error },
        'Unusable domain event: skipped',
      );
    }
  };
}

/**
 * `domain-events` / `relay`: publishes the outbox (Phase 6 decision D1). Runs every 2 s and on
 * the API's nudge; concurrent runs never share a row (SKIP LOCKED), and deterministic job ids
 * make a re-run after a crash harmless.
 */
export function createOutboxRelayProcessor(deps: OutboxRelayDeps): JobProcessor {
  return async (job: Job, context: WorkerContext) => {
    if (job.name !== 'relay') return { status: 'unknown_job' };
    const handle = createRowHandler(deps, context.logger);
    let published = 0;
    let failed = 0;
    for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
      const result = await deps.repository.relayBatch(BATCH, handle);
      published += result.published;
      failed += result.failed;
      if (result.published + result.failed < BATCH) break;
    }
    if (published + failed > 0) context.logger.info({ published, failed }, 'Outbox relayed');
    return { published, failed };
  };
}
