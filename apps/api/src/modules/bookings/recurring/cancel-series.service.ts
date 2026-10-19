import type { EpochMs } from '@scheduler/scheduling';

import type { Clock } from '../../../lib/clock';
import { NotFoundError } from '../../../lib/errors';
import type { BookingRepository } from '../booking.repository';
import { cancelBlockedBy } from '../policy';
import type { PolicyRule, PolicySettings } from '../policy';

import { datesOf, upcomingOf } from './series-view';

export interface SeriesCancelDeps {
  bookings: Pick<BookingRepository, 'withHostLock'>;
  clock: Clock;
}

export interface CancelFutureCommand {
  seriesId: string;
  /** Every live date starting at or after this (and not started yet) is cancelled. */
  from: EpochMs;
  by: 'owner' | 'invitee';
  reason: string | null;
  /** The locks to hold: the series' hosts. */
  hostIds: readonly string[];
  /** The invitee's cancel policy (dates inside the notice stay); the owner passes none. */
  policy?: PolicySettings;
  /** How the caller words a refusal (the manage page's POLICY_VIOLATION). */
  refuse: (rule: PolicyRule) => Error;
}

/** What an "all future" cancellation did: the dates it took away (none: nothing changed). */
export interface CancelFutureResult {
  cancelledIds: string[];
  hostIds: string[];
}

/**
 * Phase 13 M5: "cancel all future". Under the hosts' locks and the series' own row lock, every
 * live date from `from` on is cancelled (each through `tx.cancel`, so SEQUENCE and the series
 * version move); the rule then ends at the last date kept (`UNTIL`), or — nothing kept — the
 * series is cancelled. One `booking.series-cancelled` event tells everyone once.
 */
export function createSeriesCancel(deps: SeriesCancelDeps) {
  return {
    async cancelFuture(command: CancelFutureCommand): Promise<CancelFutureResult> {
      const now = deps.clock.now();
      return deps.bookings.withHostLock(command.hostIds, async (tx) => {
        const series = await tx.series.lock(command.seriesId);
        if (series === null) throw new NotFoundError('Not found');
        const upcoming = upcomingOf(series, Math.max(command.from, now + 1));
        const { policy } = command;
        const allowed =
          policy === undefined
            ? upcoming
            : upcoming.filter((date) => cancelBlockedBy(date, policy, now) === null);
        if (allowed.length === 0) {
          const [blocked] = upcoming;
          if (blocked !== undefined && policy !== undefined) {
            throw command.refuse(cancelBlockedBy(blocked, policy, now) ?? 'not_active');
          }
          return { cancelledIds: [], hostIds: [] };
        }
        for (const date of allowed) {
          await tx.cancel(date.id, { reason: command.reason, by: command.by, now });
        }
        // The rule ends at the date before the first one taken away (none before: the series
        // is cancelled by the last `tx.cancel`).
        const taken = new Set(allowed.map((date) => date.id));
        const dates = datesOf(series);
        const firstCut = dates.findIndex(({ holder }) => taken.has(holder.id));
        const kept = firstCut > 0 ? dates[firstCut - 1] : undefined;
        if (kept !== undefined) await tx.series.endAt(series.id, kept.rule.start);
        const [first] = allowed;
        if (first !== undefined) {
          await tx.outbox('booking.series-cancelled', {
            bookingId: first.id,
            hostId: series.organizerId,
            version: first.version + 1,
            seriesId: series.id,
            bookingIds: allowed.map((date) => date.id),
            cancelledBy: command.by,
          });
        }
        return {
          cancelledIds: allowed.map((date) => date.id),
          hostIds: [...new Set(allowed.flatMap((date) => [date.hostId, ...date.hostIds]))],
        };
      });
    },
  };
}

export type SeriesCancel = ReturnType<typeof createSeriesCancel>;
