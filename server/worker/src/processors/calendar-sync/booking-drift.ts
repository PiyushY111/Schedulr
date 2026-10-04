import type { NeedsAttentionReason } from '@scheduler/db';
import { toIsoUtc } from '@scheduler/scheduling';
import type { EpochMs } from '@scheduler/scheduling';

import type { AttentionDetail, SyncStateRepository } from './sync-state.repository';

/** What Google says about a booking's event right now. */
export type GoogleObservation =
  | { kind: 'gone' }
  | { kind: 'present'; start: EpochMs; end: EpochMs; bookingVersion: number | null };

/** An active booking whose Google event we can compare. */
export interface DriftBooking {
  id: string;
  externalEventId: string;
  start: EpochMs;
  end: EpochMs;
  version: number;
  needsAttention: NeedsAttentionReason | null;
}

export type DriftVerdict =
  | { action: 'flag'; reason: NeedsAttentionReason; detail: AttentionDetail }
  | { action: 'clear' }
  | { action: 'none' };

export interface AttentionNotice {
  bookingId: string;
  reason: NeedsAttentionReason;
  detail: AttentionDetail;
}

export interface DriftDeps {
  repository: Pick<SyncStateRepository, 'markNeedsAttention' | 'clearNeedsAttention'>;
  /** Tells the owner (email, deduped per booking and reason). */
  notify: (notice: AttentionNotice) => Promise<void>;
}

export interface DriftResult {
  flagged: number;
  cleared: number;
}

const unflagged = (booking: DriftBooking): DriftVerdict =>
  booking.needsAttention === null ? { action: 'none' } : { action: 'clear' };

/**
 * Phase 9 M3: does the booking still match its Google event? Never changes the booking itself —
 * the owner decides. An event carrying an older booking version than the booking is ours, with
 * our write still on its way (e.g. right after a reschedule): not drift.
 */
export function assessDrift(booking: DriftBooking, observed: GoogleObservation): DriftVerdict {
  if (observed.kind === 'gone') {
    return {
      action: 'flag',
      reason: 'GOOGLE_EVENT_DELETED',
      detail: { googleStartUtc: null, googleEndUtc: null },
    };
  }
  if (observed.bookingVersion !== null && observed.bookingVersion < booking.version)
    return { action: 'none' };
  if (observed.start === booking.start && observed.end === booking.end) return unflagged(booking);
  return {
    action: 'flag',
    reason: 'GOOGLE_EVENT_MOVED',
    detail: { googleStartUtc: toIsoUtc(observed.start), googleEndUtc: toIsoUtc(observed.end) },
  };
}

/**
 * Applies verdicts: flag (refreshing the detail) or clear. The owner hears about a booking only
 * when its reason changes; a booking that stopped being active meanwhile is left alone.
 */
export async function settleDrift(
  deps: DriftDeps,
  pairs: readonly { booking: DriftBooking; observed: GoogleObservation }[],
): Promise<DriftResult> {
  const result: DriftResult = { flagged: 0, cleared: 0 };
  for (const { booking, observed } of pairs) {
    const verdict = assessDrift(booking, observed);
    if (verdict.action === 'clear') {
      await deps.repository.clearNeedsAttention(booking.id);
      result.cleared += 1;
    } else if (verdict.action === 'flag') {
      const marked = await deps.repository.markNeedsAttention(
        booking.id,
        verdict.reason,
        verdict.detail,
      );
      if (!marked) continue;
      result.flagged += 1;
      if (booking.needsAttention !== verdict.reason)
        await deps.notify({
          bookingId: booking.id,
          reason: verdict.reason,
          detail: verdict.detail,
        });
    }
  }
  return result;
}
