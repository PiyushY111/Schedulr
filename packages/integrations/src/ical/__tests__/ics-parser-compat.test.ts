import ICAL from 'ical.js';
import nodeIcal from 'node-ical';
import { describe, expect, it } from 'vitest';

import { fromIsoUtc } from '@scheduler/scheduling';

import { bookingIcs } from '../booking-ics';
import type { BookingIcsSource } from '../booking-ics';

/**
 * The same `.ics` read by two independent parsers must agree on what calendar clients key on:
 * UID (update, not duplicate), SEQUENCE (newer wins), the times, and METHOD (REQUEST/CANCEL).
 * The three files are kept in `__fixtures__` for the manual import check
 * (docs/runbooks/ics-import-check.md).
 */

const OPTIONS = {
  organizerEmail: 'no-reply@scheduler.test',
  apiHost: 'api.scheduler.test',
  webUrl: 'https://app.scheduler.test',
  manageUrl: 'https://app.scheduler.test/manage/tok_example',
  now: fromIsoUtc('2026-10-01T12:00:00Z'),
};

const CREATED: BookingIcsSource = {
  uid: 'bk_Ab3dEf5hIj',
  icsUid: 'bk_Ab3dEf5hIj',
  icsSequence: 0,
  status: 'CONFIRMED',
  start: fromIsoUtc('2026-10-05T04:30:00Z'),
  end: fromIsoUtc('2026-10-05T05:00:00Z'),
  title: 'Intro call; 30 min, "quick"',
  hostName: 'Piyush Owner',
  invitee: { name: 'Alice Ng', email: 'alice@example.com' },
  guests: [{ name: 'bob@example.com', email: 'bob@example.com' }],
  locationText: 'Google Meet',
  meetingUrl: 'https://meet.google.com/abc-defg-hij',
};
/** A reschedule is a new booking row in the same chain: same calendar UID, higher SEQUENCE. */
const RESCHEDULED: BookingIcsSource = {
  ...CREATED,
  uid: 'bk_Kl2mNo4pQr',
  icsSequence: 1,
  start: fromIsoUtc('2026-10-06T09:00:00Z'),
  end: fromIsoUtc('2026-10-06T09:30:00Z'),
};
const CANCELLED: BookingIcsSource = { ...RESCHEDULED, icsSequence: 2, status: 'CANCELLED' };

const FILES = [
  ['create', CREATED, 'REQUEST'],
  ['reschedule', RESCHEDULED, 'REQUEST'],
  ['cancel', CANCELLED, 'CANCEL'],
] as const;

interface Parsed {
  uid: string;
  sequence: number;
  start: string;
  end: string;
  method: string;
  status: string;
  summary: string;
}

function withIcalJs(ics: string): Parsed {
  const calendar = new ICAL.Component(ICAL.parse(ics));
  const vevent = calendar.getFirstSubcomponent('vevent');
  const event = new ICAL.Event(vevent ?? undefined);
  return {
    uid: event.uid,
    sequence: event.sequence,
    start: event.startDate.toJSDate().toISOString(),
    end: event.endDate.toJSDate().toISOString(),
    method: String(calendar.getFirstPropertyValue('method')),
    status: String(vevent?.getFirstPropertyValue('status')),
    summary: event.summary,
  };
}

function withNodeIcal(ics: string): Parsed {
  const parsed = nodeIcal.sync.parseICS(ics);
  const event = Object.values(parsed).find((component) => component?.type === 'VEVENT');
  const calendar = parsed.vcalendar as { method?: string } | undefined;
  if (event?.type !== 'VEVENT') throw new Error('node-ical found no VEVENT');
  return {
    uid: event.uid,
    sequence: Number(event.sequence),
    start: event.start.toISOString(),
    end: event.end?.toISOString() ?? 'missing DTEND',
    method: String(calendar?.method),
    status: String(event.status),
    summary: typeof event.summary === 'string' ? event.summary : event.summary.val,
  };
}

describe('.ics read by ical.js and node-ical', () => {
  it.each(FILES)('agrees on the %s file', async (name, source, method) => {
    const ics = bookingIcs(source, OPTIONS);

    const fromIcalJs = withIcalJs(ics);
    const fromNodeIcal = withNodeIcal(ics);

    expect(fromNodeIcal).toEqual(fromIcalJs);
    expect(fromIcalJs).toMatchObject({
      uid: 'bk_Ab3dEf5hIj@api.scheduler.test',
      sequence: source.icsSequence,
      start: new Date(source.start).toISOString(),
      end: new Date(source.end).toISOString(),
      method,
      summary: 'Intro call; 30 min, "quick" — Alice Ng & Piyush Owner',
    });
    await expect(ics).toMatchFileSnapshot(`__fixtures__/${name}.ics`);
  });

  it('keeps one UID across the chain, so clients update instead of duplicating', () => {
    const uids = FILES.map(([, source]) => withNodeIcal(bookingIcs(source, OPTIONS)).uid);
    const sequences = FILES.map(([, source]) => withIcalJs(bookingIcs(source, OPTIONS)).sequence);

    expect(new Set(uids).size).toBe(1);
    expect(sequences).toEqual([0, 1, 2]);
  });
});
