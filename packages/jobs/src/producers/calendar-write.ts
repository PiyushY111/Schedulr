import type { JobsOptions } from 'bullmq';

import { calendarWriteJobIds, calendarWriteJobOptions } from '../calendar';
import type { CalendarWriteSnapshot, CancelEventPayload, EnsureMeetLinkPayload } from '../calendar';
import { enqueue } from '../create-queue';
import type { QueueName } from '../names';

interface CalendarWriteQueue {
  readonly name: typeof QueueName.CALENDAR_WRITE;
  add(name: string, data: unknown, opts?: JobsOptions): Promise<unknown>;
}

/** Phase 13 M5: a series' event is its own (one per series), versioned by the series. */
const eventKeyOf = (payload: { bookingId: string; seriesId?: string | undefined }) =>
  payload.seriesId ?? payload.bookingId;

/**
 * Puts a booking version on the destination calendar. The job id is per version: enqueuing the
 * same version twice is a no-op, and a newer version gets its own job (Phase 6 outbox, dev CLI).
 */
export const enqueueCalendarUpsert = (
  queue: CalendarWriteQueue,
  snapshot: CalendarWriteSnapshot,
  /** Phase 9 M3: an owner-requested re-write of the same version gets its own job. */
  { restoreRequestedAt }: { restoreRequestedAt?: number | undefined } = {},
) =>
  enqueue(queue, 'upsert-event', snapshot, {
    ...calendarWriteJobOptions,
    jobId:
      restoreRequestedAt === undefined
        ? calendarWriteJobIds.upsert(eventKeyOf(snapshot), snapshot.version)
        : calendarWriteJobIds.restore(eventKeyOf(snapshot), snapshot.version, restoreRequestedAt),
  });

export const enqueueCalendarCancel = (queue: CalendarWriteQueue, payload: CancelEventPayload) =>
  enqueue(queue, 'cancel-event', payload, {
    ...calendarWriteJobOptions,
    jobId: calendarWriteJobIds.cancel(eventKeyOf(payload), payload.version),
  });

/** Google creates Meet links asynchronously: poll the event until the conference is ready. */
export const MEET_POLL_DELAY_MS = 2000;

export const enqueueEnsureMeetLink = (queue: CalendarWriteQueue, payload: EnsureMeetLinkPayload) =>
  enqueue(queue, 'ensure-meet-link', payload, {
    ...calendarWriteJobOptions,
    delay: MEET_POLL_DELAY_MS,
    jobId: calendarWriteJobIds.meet(eventKeyOf(payload), payload.version),
  });
