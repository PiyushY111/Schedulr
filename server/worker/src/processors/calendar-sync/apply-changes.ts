import type { ExternalBusyEvent, ExternalEventChange } from '@scheduler/integrations';
import type { Interval } from '@scheduler/scheduling';

import type { GoogleObservation } from './booking-drift';

/** An event that may be a booking's: `booking-drift` compares it with the booking. */
export interface DriftCandidate {
  externalEventId: string;
  observed: GoogleObservation;
}

export interface ChangePlan {
  /** Inside the sync window: written as busy blocks (upsert by calendar + event id). */
  upserts: ExternalBusyEvent[];
  /** Cancelled, never busy, or moved outside the window: their blocks go. */
  deletes: string[];
  drift: DriftCandidate[];
}

const overlaps = (event: ExternalBusyEvent, window: Interval) =>
  event.start < window.end && event.end > window.start;

/**
 * Phase 9 M2: one page of Google's delta → busy-block writes. Stores events exactly as the full
 * import does (the free / declined / all-day toggles filter at read time), so an incremental pass
 * and a re-import converge on the same rows. Our own events (`bookingId`) stay blocks too — the
 * busy source never counts them — and also become drift checks, as does every removal (a deleted
 * event carries no properties, so the booking is looked up by event id).
 */
export function planChanges(changes: readonly ExternalEventChange[], window: Interval): ChangePlan {
  const last = new Map<string, ExternalEventChange>();
  for (const change of changes) {
    const id = change.type === 'upsert' ? change.event.externalEventId : change.externalEventId;
    last.set(id, change);
  }

  const upserts: ExternalBusyEvent[] = [];
  const deletes: string[] = [];
  const drift: DriftCandidate[] = [];
  for (const [externalEventId, change] of last) {
    if (change.type === 'removed') {
      deletes.push(externalEventId);
      drift.push({ externalEventId, observed: { kind: 'gone' } });
      continue;
    }
    const { event, bookingVersion } = change;
    if (overlaps(event, window)) upserts.push(event);
    else deletes.push(externalEventId);
    if (event.bookingId !== null && !event.isAllDay) {
      drift.push({
        externalEventId,
        observed: { kind: 'present', start: event.start, end: event.end, bookingVersion },
      });
    }
  }
  return { upserts, deletes, drift };
}
