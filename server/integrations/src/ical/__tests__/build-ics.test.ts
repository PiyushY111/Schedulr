import ICAL from 'ical.js';
import { describe, expect, it } from 'vitest';

import { fromIsoUtc } from '@scheduler/scheduling';

import { bookingIcs } from '../booking-ics';
import { buildIcs } from '../build-ics';
import type { IcsInput } from '../build-ics';
import { foldLine } from '../fold';

const INPUT: IcsInput = {
  method: 'REQUEST',
  uid: 'Ab3dEf5hIj7lMn9pQr1tUv@scheduler.test',
  sequence: 0,
  dtstamp: fromIsoUtc('2026-10-01T12:00:00Z'),
  start: fromIsoUtc('2026-10-05T04:30:00Z'),
  end: fromIsoUtc('2026-10-05T05:00:00Z'),
  summary: '30 min intro — Alice & Piyush',
  description: 'Manage: https://app.test/manage/abc\nNotes: bring slides; thanks, Alice',
  location: 'https://meet.google.com/abc-defg-hij',
  url: 'https://app.test/booking/Ab3d',
  organizer: { name: 'Piyush', email: 'no-reply@scheduler.test' },
  attendees: [{ name: 'Alice', email: 'alice@example.com' }],
  status: 'CONFIRMED',
};

const parse = (ics: string) => {
  const calendar = new ICAL.Component(ICAL.parse(ics));
  const event = new ICAL.Event(calendar.getFirstSubcomponent('vevent') ?? undefined);
  return { calendar, event, vevent: calendar.getFirstSubcomponent('vevent') };
};
const lines = (ics: string) => ics.split('\r\n');

describe('buildIcs', () => {
  it('parses with ical.js and round-trips the key fields', () => {
    const { calendar, event, vevent } = parse(buildIcs(INPUT));

    expect(calendar.getFirstPropertyValue('method')).toBe('REQUEST');
    expect(event.uid).toBe(INPUT.uid);
    expect(event.sequence).toBe(0);
    expect(event.startDate.toJSDate().toISOString()).toBe('2026-10-05T04:30:00.000Z');
    expect(event.endDate.toJSDate().toISOString()).toBe('2026-10-05T05:00:00.000Z');
    expect(event.summary).toBe(INPUT.summary);
    expect(event.description).toBe(INPUT.description);
    expect(event.location).toBe(INPUT.location);
    expect(vevent?.getFirstPropertyValue('status')).toBe('CONFIRMED');
    expect(String(vevent?.getFirstPropertyValue('organizer'))).toBe(
      'mailto:no-reply@scheduler.test',
    );
    expect(String(vevent?.getFirstProperty('attendee')?.getParameter('cn'))).toBe('Alice');
  });

  it('uses CRLF only, UTC times and the expected envelope', () => {
    const ics = buildIcs(INPUT);

    expect(ics.replaceAll('\r\n', '')).not.toMatch(/[\r\n]/);
    expect(
      ics.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Scheduler//Booking//EN\r\n'),
    ).toBe(true);
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(lines(ics)).toContain('DTSTART:20261005T043000Z');
    expect(lines(ics)).toContain('DTSTAMP:20261001T120000Z');
    expect(lines(ics)).toContain('TRANSP:OPAQUE');
  });

  it('escapes TEXT values', () => {
    const ics = buildIcs({ ...INPUT, summary: 'a;b,c\\d\ne' });

    expect(lines(ics)).toContain('SUMMARY:a\\;b\\,c\\\\d\\ne');
    expect(parse(ics).event.summary).toBe('a;b,c\\d\ne');
  });

  it('folds every line to at most 75 octets without splitting a character', () => {
    const long = `${'नमस्ते 🙂 '.repeat(40)}end`;
    const ics = buildIcs({ ...INPUT, summary: long, description: long });

    for (const line of lines(ics)) expect(Buffer.byteLength(line, 'utf8')).toBeLessThanOrEqual(75);
    expect(ics).not.toContain('�');
    expect(parse(ics).event.summary).toBe(long);
  });

  it('neutralises header and parameter injection through names', () => {
    const ics = buildIcs({
      ...INPUT,
      attendees: [
        { name: 'Alice\r\nATTENDEE:mailto:evil@example.com', email: 'alice@example.com' },
      ],
      organizer: { name: 'Pi;yush:"x"', email: 'no-reply@scheduler.test' },
    });

    const attendees = parse(ics).vevent?.getAllProperties('attendee') ?? [];
    expect(attendees).toHaveLength(1);
    expect(lines(ics).filter((line) => line.startsWith('ATTENDEE:'))).toEqual([]);
    expect(String(parse(ics).vevent?.getFirstProperty('organizer')?.getParameter('cn'))).toBe(
      "Pi;yush:'x'",
    );
  });

  it('keeps the UID and bumps SEQUENCE on reschedule; CANCEL on cancel', () => {
    const moved = parse(
      buildIcs({
        ...INPUT,
        sequence: 1,
        start: fromIsoUtc('2026-10-06T04:30:00Z'),
        end: fromIsoUtc('2026-10-06T05:00:00Z'),
      }),
    );
    const cancelled = parse(
      buildIcs({ ...INPUT, sequence: 2, method: 'CANCEL', status: 'CANCELLED' }),
    );

    expect([moved.event.uid, moved.event.sequence]).toEqual([INPUT.uid, 1]);
    expect(moved.event.startDate.toJSDate().toISOString()).toBe('2026-10-06T04:30:00.000Z');
    expect(cancelled.calendar.getFirstPropertyValue('method')).toBe('CANCEL');
    expect(cancelled.vevent?.getFirstPropertyValue('status')).toBe('CANCELLED');
    expect(cancelled.event.sequence).toBe(2);
  });

  it('writes the instant as UTC whatever zone it was booked in (Kolkata, New York DST week)', () => {
    const kolkata = buildIcs({
      ...INPUT,
      start: fromIsoUtc('2026-10-05T10:00:00+05:30'),
      end: fromIsoUtc('2026-10-05T10:30:00+05:30'),
    });
    const newYork = buildIcs({
      ...INPUT,
      start: fromIsoUtc('2026-11-01T01:30:00-05:00'),
      end: fromIsoUtc('2026-11-01T02:00:00-05:00'),
    });

    expect(lines(kolkata)).toContain('DTSTART:20261005T043000Z');
    expect(lines(newYork)).toContain('DTSTART:20261101T063000Z');
  });

  it('omits optional fields that are absent', () => {
    const ics = buildIcs({ ...INPUT, location: null, url: null, description: '' });

    expect(ics).not.toMatch(/^(LOCATION|URL):/m);
  });
});

describe('foldLine', () => {
  it('leaves short lines alone and continues long ones with a space', () => {
    expect(foldLine('SHORT:x')).toBe('SHORT:x');
    const folded = foldLine(`X:${'a'.repeat(200)}`).split('\r\n');
    expect(folded.slice(1).every((line) => line.startsWith(' '))).toBe(true);
    expect(folded.map((line, i) => (i === 0 ? line : line.slice(1))).join('')).toBe(
      `X:${'a'.repeat(200)}`,
    );
  });
});

describe('bookingIcs', () => {
  const source = {
    uid: 'Ab3dEf5hIj7lMn9pQr1tUv',
    icsUid: 'Ab3dEf5hIj7lMn9pQr1tUv',
    icsSequence: 1,
    status: 'CONFIRMED' as const,
    start: fromIsoUtc('2026-10-05T10:00:00Z'),
    end: fromIsoUtc('2026-10-05T10:30:00Z'),
    title: 'Intro',
    hostName: 'Piyush',
    invitee: { name: 'Alice', email: 'alice@example.com' },
    guests: [{ name: 'kim', email: 'kim@example.com' }],
    locationText: 'Google Meet',
    meetingUrl: 'https://meet.google.com/abc-defg-hij',
  };
  const options = {
    organizerEmail: 'no-reply@scheduler.test',
    apiHost: 'api.scheduler.test',
    webUrl: 'https://app.test',
    now: fromIsoUtc('2026-10-01T12:00:00Z'),
  };

  it('builds a request with the chain UID, both people and the manage link', () => {
    const { event, vevent } = parse(
      bookingIcs(source, { ...options, manageUrl: 'https://app.test/manage/t' }),
    );

    expect(event.uid).toBe('Ab3dEf5hIj7lMn9pQr1tUv@api.scheduler.test');
    expect(event.summary).toBe('Intro — Alice & Piyush');
    expect(event.location).toBe('https://meet.google.com/abc-defg-hij');
    expect(event.description).toBe(
      'Reschedule or cancel: https://app.test/manage/t\nJoin: https://meet.google.com/abc-defg-hij',
    );
    expect(vevent?.getAllProperties('attendee')).toHaveLength(2);
  });

  it('cancels with the same UID and no manage link for guests', () => {
    const ics = bookingIcs(
      {
        ...source,
        status: 'CANCELLED',
        icsSequence: 2,
        meetingUrl: null,
        locationText: '221B Baker St',
      },
      options,
    );
    const { calendar, event } = parse(ics);

    expect(calendar.getFirstPropertyValue('method')).toBe('CANCEL');
    expect(event.description).toBeNull();
    expect(event.location).toBe('221B Baker St');
  });
});
