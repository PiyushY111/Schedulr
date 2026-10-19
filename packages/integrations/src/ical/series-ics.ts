import {
  DAY_MS,
  MINUTE_MS,
  offsetAt,
  parseZone,
  rruleOf,
  toIsoUtc,
  zoneTransitions,
} from '@scheduler/scheduling';
import type { EpochMs, IanaZone, RecurrenceFreq } from '@scheduler/scheduling';

import type { BookingIcsOptions } from './booking-ics';
import { calendarOf, veventLines } from './build-ics';
import type { IcsEventInput, IcsPerson } from './build-ics';

/** Phase 13 M5: a recurring series as one calendar object (the invitee's copy). */
export interface SeriesIcsSource {
  /** The booking whose page the file links to (the series' first occurrence). */
  uid: string;
  /** `RecurringSeries.icsUid`: stable for the series. */
  icsUid: string;
  /** Bumped on every change of the series (a cancelled or moved occurrence, the end moved). */
  icsSequence: number;
  status: 'ACTIVE' | 'CANCELLED';
  /** The zone the rule keeps the wall time in. */
  timeZone: string;
  freq: RecurrenceFreq;
  count: number;
  /** Set once later occurrences were cancelled: the last one kept. */
  until: EpochMs | null;
  /** The first occurrence as the rule has it (DTSTART), whatever happened to it since. */
  first: { start: EpochMs; end: EpochMs };
  /** Original starts of cancelled occurrences. */
  exdates: readonly EpochMs[];
  /** Detached (rescheduled) occurrences: where each now is. */
  overrides: readonly { recurrenceId: EpochMs; start: EpochMs; end: EpochMs }[];
  title: string;
  hostName: string;
  invitee: IcsPerson;
  guests: readonly IcsPerson[];
  locationText: string | null;
  meetingUrl: string | null;
}

/** One date of the rule: where the rule put it, and the booking that holds it now. */
export interface SeriesDateInput {
  ruleStart: EpochMs;
  ruleEnd: EpochMs;
  holderStart: EpochMs;
  holderEnd: EpochMs;
  /** The holder is CONFIRMED or PENDING (else the date is off: an EXDATE). */
  live: boolean;
  /** The holder was rescheduled away from the rule's date (a RECURRENCE-ID override). */
  moved: boolean;
}

/**
 * The rule's dates (in order) → DTSTART, EXDATEs and overrides: a date that is off is left out,
 * a moved one that is still on is an override of its original start.
 */
export function seriesTimesOf(
  dates: readonly SeriesDateInput[],
): Pick<SeriesIcsSource, 'first' | 'exdates' | 'overrides'> {
  const [first] = dates;
  if (first === undefined) throw new RangeError('A series has dates');
  return {
    first: { start: first.ruleStart, end: first.ruleEnd },
    exdates: dates.filter((date) => !date.live).map((date) => date.ruleStart),
    overrides: dates
      .filter((date) => date.live && date.moved)
      .map((date) => ({
        recurrenceId: date.ruleStart,
        start: date.holderStart,
        end: date.holderEnd,
      })),
  };
}

/** A year before the series is covered too, so every client finds the offset in force. */
const ZONE_LOOKBACK_MS = 366 * DAY_MS;
/** A series spans at most 24 × 2 weeks; this covers it and its overrides. */
const ZONE_LOOKAHEAD_MS = 400 * DAY_MS;

const offsetText = (minutes: number) => {
  const sign = minutes < 0 ? '-' : '+';
  const absolute = Math.abs(minutes);
  const hours = String(Math.floor(absolute / 60)).padStart(2, '0');
  return `${sign}${hours}${String(absolute % 60).padStart(2, '0')}`;
};

const localStamp = (instant: EpochMs, offsetMinutes: number) =>
  toIsoUtc(instant + offsetMinutes * MINUTE_MS)
    .slice(0, 19)
    .replace(/[-:]/g, '');

/**
 * The zone's offsets around the series, each change as its own observance (no rule to get
 * wrong). A zone that does not change gets one STANDARD observance.
 */
export function vtimezoneLines(zone: IanaZone, from: EpochMs, to: EpochMs): string[] {
  const start = from - ZONE_LOOKBACK_MS;
  const changes = zoneTransitions(zone, start, to + ZONE_LOOKAHEAD_MS);
  const observances =
    changes.length === 0
      ? [
          [
            'BEGIN:STANDARD',
            'DTSTART:19700101T000000',
            `TZOFFSETFROM:${offsetText(offsetAt(zone, from))}`,
            `TZOFFSETTO:${offsetText(offsetAt(zone, from))}`,
            'END:STANDARD',
          ],
        ]
      : changes.map((change) => {
          const kind = change.offsetAfter > change.offsetBefore ? 'DAYLIGHT' : 'STANDARD';
          return [
            `BEGIN:${kind}`,
            `DTSTART:${localStamp(change.at, change.offsetBefore)}`,
            `TZOFFSETFROM:${offsetText(change.offsetBefore)}`,
            `TZOFFSETTO:${offsetText(change.offsetAfter)}`,
            `END:${kind}`,
          ];
        });
  return ['BEGIN:VTIMEZONE', `TZID:${zone}`, ...observances.flat(), 'END:VTIMEZONE'];
}

/**
 * The series `.ics` (pure): a VTIMEZONE, one VEVENT with the RRULE (`COUNT`, or `UNTIL` once
 * the later occurrences were cancelled) and an EXDATE per cancelled occurrence, plus a VEVENT
 * with the same UID and a RECURRENCE-ID for each detached one. `METHOD:CANCEL` once the whole
 * series is off.
 */
export function seriesIcs(source: SeriesIcsSource, options: BookingIcsOptions): string {
  const zone = parseZone(source.timeZone);
  const cancelled = source.status === 'CANCELLED';
  const location = source.meetingUrl ?? source.locationText;
  const description = [
    options.manageUrl ? `Reschedule or cancel: ${options.manageUrl}` : null,
    source.meetingUrl && source.locationText !== source.meetingUrl
      ? `Join: ${source.meetingUrl}`
      : null,
  ]
    .filter((line): line is string => line !== null)
    .join('\n');
  const event = (start: EpochMs, end: EpochMs): IcsEventInput => ({
    uid: source.icsUid.includes('@') ? source.icsUid : `${source.icsUid}@${options.apiHost}`,
    sequence: source.icsSequence,
    dtstamp: options.now,
    start,
    end,
    summary: `${source.title} — ${source.invitee.name} & ${source.hostName}`,
    description,
    location,
    url: `${options.webUrl}/booking/${source.uid}`,
    organizer: { name: source.hostName, email: options.organizerEmail },
    attendees: [source.invitee, ...source.guests],
    status: cancelled ? 'CANCELLED' : 'CONFIRMED',
  });
  const rule = {
    freq: source.freq,
    count: source.count,
    ...(source.until === null ? {} : { until: source.until }),
  };
  const master = veventLines(event(source.first.start, source.first.end), {
    zone,
    rrule: rruleOf(rule),
    exdates: source.exdates,
  });
  const overrides = cancelled
    ? []
    : source.overrides.flatMap((override) =>
        veventLines(event(override.start, override.end), {
          zone,
          recurrenceId: override.recurrenceId,
        }),
      );
  const last = Math.max(source.first.end, ...source.overrides.map((override) => override.end));
  return calendarOf(cancelled ? 'CANCEL' : 'REQUEST', [
    ...vtimezoneLines(zone, source.first.start, last),
    ...master,
    ...overrides,
  ]);
}
