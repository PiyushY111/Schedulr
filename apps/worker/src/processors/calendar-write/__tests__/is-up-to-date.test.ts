import { describe, expect, it } from 'vitest';

import { eventContentHash } from '@scheduler/integrations';
import type { CalendarEventInput, ExternalEventRef } from '@scheduler/integrations';
import { fromIsoUtc, parseZone } from '@scheduler/scheduling';

import { isUpToDate } from '../calendar-writer';

const input: CalendarEventInput = {
  bookingId: '0b1c8a1e-3f7e-4c1a-9b7a-2a4f8f7b9c10',
  version: 2,
  summary: 'Intro with Sam',
  description: '',
  start: fromIsoUtc('2026-10-06T10:00:00Z'),
  end: fromIsoUtc('2026-10-06T10:30:00Z'),
  timeZone: parseZone('UTC'),
  attendees: [],
  location: null,
  conference: null,
  sendUpdates: 'none',
};

const ref = (overrides: Partial<ExternalEventRef> = {}): ExternalEventRef => ({
  externalEventId: 'sch1',
  htmlLink: '',
  status: 'confirmed',
  meetingUrl: null,
  conferenceStatus: 'none',
  contentHash: eventContentHash(input),
  start: input.start,
  end: input.end,
  bookingVersion: 2,
  ...overrides,
});

describe('isUpToDate (skip identical writes)', () => {
  it('skips an event that matches what we would write', () => {
    expect(isUpToDate(ref(), input)).toBe(true);
  });

  it('re-writes an event someone moved in Google, although our private hash still matches', () => {
    const moved = ref({
      start: fromIsoUtc('2026-10-06T15:00:00Z'),
      end: fromIsoUtc('2026-10-06T15:30:00Z'),
    });

    expect(isUpToDate(moved, input)).toBe(false);
  });

  it('re-writes a cancelled event and one whose content changed', () => {
    expect(isUpToDate(ref({ status: 'cancelled' }), input)).toBe(false);
    expect(isUpToDate(ref({ contentHash: 'other' }), input)).toBe(false);
  });

  it('trusts the hash when Google gave no timed start/end', () => {
    expect(isUpToDate(ref({ start: null, end: null }), input)).toBe(true);
  });
});
