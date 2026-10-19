import { toIsoUtc } from '@scheduler/scheduling';
import type { EpochMs } from '@scheduler/scheduling';
import { seriesDatesOf } from '@scheduler/shared';
import type { SeriesView } from '@scheduler/shared';

import type { SeriesMember, SeriesRecord } from './series.repository';

const LIVE: ReadonlySet<string> = new Set(['CONFIRMED', 'PENDING']);

/** The dates of the rule in order, each with the booking that holds it now. */
export const datesOf = (series: SeriesRecord): { rule: SeriesMember; holder: SeriesMember }[] =>
  seriesDatesOf(series.members);

/** Live dates that have not started: what "cancel all future" would take away. */
export const upcomingOf = (series: SeriesRecord, from: EpochMs): SeriesMember[] =>
  datesOf(series)
    .map(({ holder }) => holder)
    .filter((holder) => LIVE.has(holder.status) && holder.start >= from);

/** The series as the invitee's manage page and the owner's drawer show it. */
export function seriesViewOf(series: SeriesRecord, now: EpochMs): SeriesView {
  return {
    freq: series.freq,
    count: series.count,
    timeZone: series.timeZone,
    status: series.status,
    occurrences: datesOf(series).map(({ rule, holder }) => ({
      index: rule.occurrenceIndex ?? 0,
      uid: holder.uid,
      startUtc: toIsoUtc(holder.start),
      endUtc: toIsoUtc(holder.end),
      status: holder.status,
      moved: holder !== rule,
    })),
    upcoming: upcomingOf(series, now + 1).length,
  };
}
