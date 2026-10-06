import { describe, expect, it } from 'vitest';

import { fromIsoUtc, parseZone } from '@scheduler/scheduling';
import type { CalendarItem } from '@scheduler/shared';

import { busyAndBlockItems, focusItems, holidayItems, sortItems } from '../items';
import type { CalendarBusyRow, OwnerCalendarRow } from '../repository';

const at = fromIsoUtc;
const UTC = parseZone('UTC');
const NEW_YORK = parseZone('America/New_York');

const calendar = (overrides: Partial<OwnerCalendarRow> = {}): OwnerCalendarRow => ({
  id: 'cal-1',
  name: 'Work',
  color: '#2563eb',
  checkConflicts: true,
  isDestination: true,
  ignoreFree: true,
  ignoreAllDay: false,
  ignoreDeclined: true,
  syncStatus: 'OK',
  lastSyncedAt: null,
  connectionActive: true,
  ...overrides,
});

const row = (id: string, overrides: Partial<CalendarBusyRow> = {}): CalendarBusyRow => ({
  id: `row-${id}`,
  calendarId: 'cal-1',
  externalEventId: id,
  start: at('2026-10-05T10:00:00Z'),
  end: at('2026-10-05T11:00:00Z'),
  transparency: 'opaque',
  isAllDay: false,
  selfResponse: null,
  bookingId: null,
  blockId: null,
  ...overrides,
});

describe('busyAndBlockItems', () => {
  it('drops our own booking events, tagged or matched by event id, and keeps unrelated busy time', () => {
    const rows = [
      row('sch1', { bookingId: '0b1c8a1e-3f7e-4c1a-9b7a-2a4f8f7b9c10' }),
      row('untagged-booking-event'),
      row('dentist'),
    ];

    const items = busyAndBlockItems(rows, [calendar()], new Set(['untagged-booking-event']));

    expect(items).toEqual([
      {
        kind: 'busy',
        id: 'row-dentist',
        startUtc: '2026-10-05T10:00:00Z',
        endUtc: '2026-10-05T11:00:00Z',
        isAllDay: false,
        calendarId: 'cal-1',
        calendarName: 'Work',
        calendarColor: '#2563eb',
      },
    ]);
  });

  it('turns blocks into deletable block items, never busy ones, even off conflict calendars', () => {
    const blockId = '4e2a9c7d-1b3f-4a5e-8c6d-9f0a1b2c3d4e';
    const items = busyAndBlockItems(
      [row('blk4e2a', { blockId })],
      [calendar({ checkConflicts: false })],
      new Set(),
    );

    expect(items).toEqual([
      {
        kind: 'block',
        id: blockId,
        startUtc: '2026-10-05T10:00:00Z',
        endUtc: '2026-10-05T11:00:00Z',
        externalEventId: 'blk4e2a',
      },
    ]);
  });

  it("applies the calendar's toggles and keeps all-day busy time as isAllDay", () => {
    const items = busyAndBlockItems(
      [
        row('free', { transparency: 'transparent' }),
        row('declined', { selfResponse: 'declined' }),
        row('offsite', {
          isAllDay: true,
          start: at('2026-10-05T00:00:00Z'),
          end: at('2026-10-06T00:00:00Z'),
        }),
      ],
      [calendar()],
      new Set(),
    );

    expect(items).toEqual([expect.objectContaining({ id: 'row-offsite', isAllDay: true })]);
  });

  it('shows nothing from a calendar that does not check conflicts (except blocks)', () => {
    expect(busyAndBlockItems([row('x')], [calendar({ checkConflicts: false })], new Set())).toEqual(
      [],
    );
  });
});

describe('focusItems', () => {
  it('keeps the wall-clock block on a DST change day (New York, 1 Nov 2026)', () => {
    const rules = [
      { id: 'r1', weekdays: [7], startMinute: 9 * 60, endMinute: 11 * 60, label: 'Deep work' },
    ];
    const range = { start: at('2026-11-01T00:00:00Z'), end: at('2026-11-02T12:00:00Z') };

    expect(focusItems(rules, range, NEW_YORK)).toEqual([
      {
        kind: 'focus',
        ruleId: 'r1',
        // 09:00 EST (UTC−5) after the 02:00 fall-back.
        startUtc: '2026-11-01T14:00:00Z',
        endUtc: '2026-11-01T16:00:00Z',
        label: 'Deep work',
      },
    ]);
  });
});

describe('holidayItems', () => {
  it('keeps only holidays whose local day touches the range', () => {
    const range = { start: at('2027-01-25T00:00:00Z'), end: at('2027-01-26T00:00:00Z') };
    const holidays = [
      { date: '2027-01-25', name: 'Inside' },
      { date: '2027-01-26', name: 'Next day' },
    ];

    expect(holidayItems(holidays, range, UTC)).toEqual([
      { kind: 'holiday', date: '2027-01-25', name: 'Inside' },
    ]);
  });
});

describe('sortItems', () => {
  it('sorts by start, all-day items first on their day', () => {
    const items: CalendarItem[] = [
      {
        kind: 'busy',
        id: 'b',
        startUtc: '2026-10-05T09:00:00Z',
        endUtc: '2026-10-05T10:00:00Z',
        isAllDay: false,
        calendarId: 'c',
        calendarName: 'C',
        calendarColor: null,
      },
      { kind: 'holiday', date: '2026-10-05', name: 'Holiday' },
      {
        kind: 'vacation',
        id: 'v',
        startDate: '2026-10-05',
        endDate: '2026-10-09',
        message: null,
      },
      {
        kind: 'focus',
        ruleId: 'f',
        startUtc: '2026-10-05T08:00:00Z',
        endUtc: '2026-10-05T09:00:00Z',
        label: null,
      },
    ];

    expect(sortItems(items, UTC).map((item) => item.kind)).toEqual([
      'vacation',
      'holiday',
      'focus',
      'busy',
    ]);
  });
});
