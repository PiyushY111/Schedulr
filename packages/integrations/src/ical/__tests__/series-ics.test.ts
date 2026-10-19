import ICAL from 'ical.js';
import { describe, expect, it } from 'vitest';

import { expandSeries, fromIsoUtc, parseZone, toIsoUtc } from '@scheduler/scheduling';

import { seriesIcs, seriesTimesOf } from '../series-ics';
import type { SeriesIcsSource } from '../series-ics';

/** Phase 13 M5: one VEVENT with the rule, EXDATEs, and RECURRENCE-ID overrides, in the zone. */

const OPTIONS = {
  organizerEmail: 'no-reply@scheduler.test',
  apiHost: 'api.scheduler.test',
  webUrl: 'https://app.scheduler.test',
  manageUrl: 'https://app.scheduler.test/manage/tok_example',
  now: fromIsoUtc('2026-10-01T12:00:00Z'),
};

const NEW_YORK = parseZone('America/New_York');
// Mondays 10:00 New York time, across the November DST change.
const OCCURRENCES = expandSeries({
  start: fromIsoUtc('2026-10-19T14:00:00Z'),
  durationMin: 30,
  zone: NEW_YORK,
  freq: 'WEEKLY',
  count: 6,
});
const at = (index: number) => {
  const occurrence = OCCURRENCES[index];
  if (occurrence === undefined) throw new Error(`No occurrence ${String(index)}`);
  return occurrence;
};

const SERIES: SeriesIcsSource = {
  uid: 'bk_Ab3dEf5hIj',
  icsUid: 'sr_9xYz',
  icsSequence: 0,
  status: 'ACTIVE',
  timeZone: 'America/New_York',
  freq: 'WEEKLY',
  count: 6,
  until: null,
  first: { start: at(0).start, end: at(0).end },
  exdates: [],
  overrides: [],
  title: 'Weekly sync',
  hostName: 'Piyush Owner',
  invitee: { name: 'Alice Ng', email: 'alice@example.com' },
  guests: [],
  locationText: 'Google Meet',
  meetingUrl: 'https://meet.google.com/abc-defg-hij',
};

/** Every instance ical.js expands from the file (EXDATE removed, overrides applied), in UTC. */
function instancesOf(ics: string): { start: string; end: string }[] {
  const calendar = new ICAL.Component(ICAL.parse(ics));
  for (const vtimezone of calendar.getAllSubcomponents('vtimezone'))
    ICAL.TimezoneService.register(vtimezone);
  const [master, ...exceptions] = calendar
    .getAllSubcomponents('vevent')
    .map((vevent) => new ICAL.Event(vevent));
  if (master === undefined) throw new Error('No VEVENT');
  for (const exception of exceptions) master.relateException(exception);
  const iterator = master.iterator();
  const instances: { start: string; end: string }[] = [];
  // ical.js ends the iteration with undefined (its types say otherwise).
  for (;;) {
    const next = iterator.next() as ICAL.Time | undefined;
    if (next === undefined || instances.length >= 50) break;
    const details = master.getOccurrenceDetails(next);
    instances.push({
      start: toIsoUtc(details.startDate.toJSDate().getTime()),
      end: toIsoUtc(details.endDate.toJSDate().getTime()),
    });
  }
  return instances;
}

const utc = (occurrence: { start: number; end: number }) => ({
  start: toIsoUtc(occurrence.start),
  end: toIsoUtc(occurrence.end),
});

describe('seriesIcs', () => {
  it('expands to every occurrence at 10:00 local, across the DST change', () => {
    const ics = seriesIcs(SERIES, OPTIONS);

    expect(instancesOf(ics)).toEqual(OCCURRENCES.map(utc));
    expect(ics).toContain('DTSTART;TZID=America/New_York:20261019T100000');
    expect(ics).toContain('RRULE:FREQ=WEEKLY;INTERVAL=1;COUNT=6');
    expect(ics).toContain('BEGIN:VTIMEZONE');
  });

  it('keeps a stable UID and the SEQUENCE given', () => {
    const calendar = new ICAL.Component(
      ICAL.parse(seriesIcs({ ...SERIES, icsSequence: 3 }, OPTIONS)),
    );
    const event = new ICAL.Event(calendar.getFirstSubcomponent('vevent') ?? undefined);

    expect(event.uid).toBe('sr_9xYz@api.scheduler.test');
    expect(event.sequence).toBe(3);
    expect(calendar.getFirstPropertyValue('method')).toBe('REQUEST');
  });

  it('leaves out a cancelled occurrence (EXDATE in the zone)', () => {
    const ics = seriesIcs({ ...SERIES, icsSequence: 1, exdates: [at(2).start] }, OPTIONS);

    expect(ics).toContain('EXDATE;TZID=America/New_York:20261102T100000');
    expect(instancesOf(ics)).toEqual(
      OCCURRENCES.filter((occurrence) => occurrence.index !== 2).map(utc),
    );
  });

  it('moves a detached occurrence with a RECURRENCE-ID override of the same UID', async () => {
    const moved = {
      recurrenceId: at(1).start,
      start: fromIsoUtc('2026-10-27T18:00:00Z'),
      end: fromIsoUtc('2026-10-27T18:30:00Z'),
    };

    const ics = seriesIcs({ ...SERIES, icsSequence: 1, overrides: [moved] }, OPTIONS);

    expect(ics).toContain('RECURRENCE-ID;TZID=America/New_York:20261026T100000');
    // Kept for the manual import check (docs/runbooks/ics-import-check.md).
    await expect(
      seriesIcs({ ...SERIES, icsSequence: 2, exdates: [at(2).start], overrides: [moved] }, OPTIONS),
    ).toMatchFileSnapshot('__fixtures__/series.ics');
    expect(instancesOf(ics)[1]).toEqual(utc(moved));
    expect(instancesOf(ics)).toHaveLength(6);
  });

  it('ends at UNTIL once all later occurrences were cancelled', () => {
    const ics = seriesIcs({ ...SERIES, icsSequence: 1, until: at(2).start }, OPTIONS);

    expect(ics).toContain('RRULE:FREQ=WEEKLY;INTERVAL=1;UNTIL=20261102T150000Z');
    expect(instancesOf(ics)).toEqual(OCCURRENCES.slice(0, 3).map(utc));
  });

  it('cancels the whole series with METHOD:CANCEL', () => {
    const calendar = new ICAL.Component(
      ICAL.parse(seriesIcs({ ...SERIES, icsSequence: 2, status: 'CANCELLED' }, OPTIONS)),
    );

    expect(calendar.getFirstPropertyValue('method')).toBe('CANCEL');
    expect(calendar.getFirstSubcomponent('vevent')?.getFirstPropertyValue('status')).toBe(
      'CANCELLED',
    );
  });

  it('describes a zone without DST with one observance', () => {
    const ics = seriesIcs(
      {
        ...SERIES,
        timeZone: 'Asia/Kolkata',
        first: {
          start: fromIsoUtc('2026-10-05T04:30:00Z'),
          end: fromIsoUtc('2026-10-05T05:00:00Z'),
        },
      },
      OPTIONS,
    );

    expect(ics.match(/BEGIN:STANDARD/g)).toHaveLength(1);
    expect(ics).toContain('TZOFFSETTO:+0530');
    expect(instancesOf(ics)[5]).toEqual({
      start: '2026-11-09T04:30:00Z',
      end: '2026-11-09T05:00:00Z',
    });
  });
});

describe('seriesTimesOf', () => {
  const date = (index: number, overrides: Partial<{ live: boolean; moved: boolean }> = {}) => ({
    ruleStart: at(index).start,
    ruleEnd: at(index).end,
    holderStart: at(index).start + (overrides.moved ? 3_600_000 : 0),
    holderEnd: at(index).end + (overrides.moved ? 3_600_000 : 0),
    live: overrides.live ?? true,
    moved: overrides.moved ?? false,
  });

  it('starts at the rule’s first date even when that date is off or moved', () => {
    const times = seriesTimesOf([date(0, { moved: true }), date(1, { live: false }), date(2)]);

    expect(times.first).toEqual({ start: at(0).start, end: at(0).end });
    expect(times.exdates).toEqual([at(1).start]);
    expect(times.overrides).toEqual([
      { recurrenceId: at(0).start, start: at(0).start + 3_600_000, end: at(0).end + 3_600_000 },
    ]);
  });

  it('leaves out a moved date that was then cancelled', () => {
    expect(seriesTimesOf([date(0), date(1, { moved: true, live: false })])).toMatchObject({
      exdates: [at(1).start],
      overrides: [],
    });
  });

  it('refuses a series without dates', () => {
    expect(() => seriesTimesOf([])).toThrow(RangeError);
  });
});
