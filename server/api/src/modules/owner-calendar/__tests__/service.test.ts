import { describe, expect, it, vi } from 'vitest';

import { createFakeCalendarProvider, createMemoryCalendarStore } from '@scheduler/integrations';
import type { HolidayProvider } from '@scheduler/integrations';
import { fromIsoUtc } from '@scheduler/scheduling';

import { fixedClock } from '../../../lib/clock';
import type {
  BlockCalendar,
  CalendarBookingRow,
  CalendarBusyRow,
  CalendarOwner,
  OwnerCalendarRepository,
} from '../repository';
import { blockIdFor, createOwnerCalendarService, roundUp } from '../service';

/** Phase 9 M7: the owner calendar's merge, blocks and quick toggles (no database). */
const OWNER = '7d2c4a9e-1b3f-4e5a-8c6d-9f0a1b2c3d4e';
const at = fromIsoUtc;
const KEY = 'block-request-0001';

const WEEKDAYS_9_TO_5 = [1, 2, 3, 4, 5].map((weekday) => ({
  weekday,
  startMinute: 9 * 60,
  endMinute: 17 * 60,
}));

const owner = (overrides: Partial<CalendarOwner> = {}): CalendarOwner => ({
  name: 'Jane Host',
  timeZone: 'UTC',
  pausedAt: null,
  schedule: { id: 'schedule-1', timeZone: 'UTC', rules: WEEKDAYS_9_TO_5 },
  ...overrides,
});

const booking: CalendarBookingRow = {
  uid: 'bk_abcdefghijklmnopqrstu',
  start: at('2026-10-05T10:00:00Z'),
  end: at('2026-10-05T10:30:00Z'),
  title: 'Intro call',
  status: 'CONFIRMED',
  inviteeName: 'Sam Lee',
  eventTypeColor: '#16a34a',
  meetingUrl: 'https://meet.google.com/abc-defg-hij',
  location: { location: { kind: 'google_meet' }, inviteePhone: null },
  externalEventId: 'schbooking',
  needsAttention: null,
};

const busyRow = (id: string, overrides: Partial<CalendarBusyRow> = {}): CalendarBusyRow => ({
  id: `row-${id}`,
  calendarId: 'cal-1',
  externalEventId: id,
  start: at('2026-10-05T13:00:00Z'),
  end: at('2026-10-05T14:00:00Z'),
  transparency: 'opaque',
  isAllDay: false,
  selfResponse: null,
  bookingId: null,
  blockId: null,
  ...overrides,
});

const destination: BlockCalendar = {
  id: 'cal-1',
  externalId: 'jane@example.com',
  connectionId: 'conn-1',
  connectionActive: true,
  writable: true,
};

const holidayProvider: Pick<HolidayProvider, 'list'> = {
  list: (country, year) =>
    country === 'IN'
      ? [
          {
            key: `${String(year)}-10-02:gandhi-jayanti`,
            date: `${String(year)}-10-02`,
            name: 'Gandhi Jayanti',
            type: 'public',
          },
        ]
      : [],
};

function setup(
  options: {
    now?: string;
    owner?: CalendarOwner;
    repo?: Partial<OwnerCalendarRepository>;
  } = {},
) {
  const repository = {
    owner: vi.fn(() => Promise.resolve(options.owner ?? owner())),
    bookingsIn: vi.fn(() => Promise.resolve([booking])),
    calendars: vi.fn(() =>
      Promise.resolve([
        {
          id: 'cal-1',
          name: 'Work',
          color: null,
          checkConflicts: true,
          isDestination: true,
          ignoreFree: true,
          ignoreAllDay: false,
          ignoreDeclined: true,
          syncStatus: 'OK' as const,
          lastSyncedAt: at('2026-10-05T07:59:55Z'),
          connectionActive: true,
        },
      ]),
    ),
    busyIn: vi.fn(() =>
      Promise.resolve([
        busyRow('schbooking', { bookingId: '0b1c8a1e-3f7e-4c1a-9b7a-2a4f8f7b9c10' }),
        busyRow('dentist'),
      ]),
    ),
    holidaysIn: vi.fn(() =>
      Promise.resolve([{ date: '2026-10-02', holidayKey: 'IN:2026-10-02:gandhi-jayanti' }]),
    ),
    vacationsIn: vi.fn(() => Promise.resolve([])),
    focusRules: vi.fn(() => Promise.resolve([])),
    overridesOn: vi.fn(() => Promise.resolve([])),
    pause: vi.fn((_owner: string, when: number) => Promise.resolve(when)),
    resume: vi.fn(() => Promise.resolve()),
    quickBlockDate: vi.fn(() => Promise.resolve(true)),
    destination: vi.fn(() => Promise.resolve<BlockCalendar | null>(destination)),
    upsertBlock: vi.fn(() => Promise.resolve()),
    findBlock: vi.fn(() => Promise.resolve(null)),
    deleteBlock: vi.fn(() => Promise.resolve()),
    ...options.repo,
  };
  const clock = fixedClock(at(options.now ?? '2026-10-05T08:00:00Z'));
  const google = createFakeCalendarProvider(createMemoryCalendarStore(), clock.now);
  const onAvailabilityChange = vi.fn(() => Promise.resolve());
  const service = createOwnerCalendarService({
    calendar: repository,
    provider: google,
    tokens: { forConnection: () => ({ getAccessToken: vi.fn(), forceRefresh: vi.fn() }) },
    holidays: holidayProvider,
    clock,
    onAvailabilityChange,
  });
  return { service, repository, google, onAvailabilityChange };
}

describe('GET /calendar merge', () => {
  it('merges each kind once: our own Google event is not a second busy item', async () => {
    const { service } = setup({
      repo: {
        vacationsIn: vi.fn(() =>
          Promise.resolve([
            { id: 'v1', startDate: '2026-10-01', endDate: '2026-10-03', message: 'Away' },
          ]),
        ),
      },
    });

    const { items } = await service.range(OWNER, {
      from: '2026-10-01T00:00:00Z',
      to: '2026-10-08T00:00:00Z',
    });

    expect(items.map((item) => item.kind)).toEqual(['vacation', 'holiday', 'booking', 'busy']);
    expect(items).toContainEqual(
      expect.objectContaining({
        kind: 'booking',
        id: 'bk_abcdefghijklmnopqrstu',
        title: 'Intro call · Sam Lee',
        eventTypeColor: '#16a34a',
        needsAttention: null,
      }),
    );
    expect(items).toContainEqual({ kind: 'holiday', date: '2026-10-02', name: 'Gandhi Jayanti' });
    expect(items.filter((item) => item.kind === 'busy')).toHaveLength(1);
  });

  it('reads each source once per request, however many rows come back (no N+1)', async () => {
    const { service, repository } = setup();

    await service.range(OWNER, { from: '2026-10-05T00:00:00Z', to: '2026-10-06T00:00:00Z' });

    for (const read of [
      repository.bookingsIn,
      repository.calendars,
      repository.busyIn,
      repository.holidaysIn,
      repository.vacationsIn,
      repository.focusRules,
    ]) {
      expect(read).toHaveBeenCalledTimes(1);
    }
  });

  it('reports pause and sync state in meta', async () => {
    const { service } = setup({ owner: owner({ pausedAt: at('2026-10-04T09:00:00Z') }) });

    const { meta } = await service.range(OWNER, {
      from: '2026-10-05T00:00:00Z',
      to: '2026-10-06T00:00:00Z',
    });

    expect(meta).toEqual({
      pausedAt: '2026-10-04T09:00:00Z',
      calendars: [
        { calendarId: 'cal-1', name: 'Work', status: 'OK', lastSyncedAt: '2026-10-05T07:59:55Z' },
      ],
      lastSyncedAt: '2026-10-05T07:59:55Z',
      canBlock: true,
    });
  });
});

describe('today', () => {
  // The booking starts at 10:00 UTC.
  it.each([
    ['09:49:59Z', false], // 10 min 1 s before
    ['09:50:00Z', true], // exactly 10 min before
    ['09:50:01Z', true], // 9 min 59 s before
    ['10:29:59Z', true], // still running
  ])('at %s the next meeting is joinable: %s', async (time, joinable) => {
    const { service } = setup({ now: `2026-10-05T${time}` });

    const today = await service.today(OWNER);

    expect(today.nextMeeting).toMatchObject({ id: 'bk_abcdefghijklmnopqrstu', joinable });
  });

  it('has no next meeting once the last one ended', async () => {
    const { service } = setup({ now: '2026-10-05T10:30:00Z' });

    expect((await service.today(OWNER)).nextMeeting).toBeNull();
  });
});

describe('blocks', () => {
  it('writes a tagged event on the destination, stores the busy row and invalidates', async () => {
    const { service, repository, google, onAvailabilityChange } = setup();

    const result = await service.createBlock(
      OWNER,
      { startUtc: '2026-10-05T14:00:00Z', endUtc: '2026-10-05T15:00:00Z' },
      KEY,
    );

    const blockId = blockIdFor(OWNER, KEY);
    expect(result).toEqual({
      created: true,
      block: {
        kind: 'block',
        id: blockId,
        startUtc: '2026-10-05T14:00:00Z',
        endUtc: '2026-10-05T15:00:00Z',
        externalEventId: `blk${blockId.replaceAll('-', '')}`,
      },
    });
    expect(await google.inspect('jane@example.com')).toEqual([
      expect.objectContaining({ blockId, summary: 'Blocked', transparency: 'opaque' }),
    ]);
    expect(repository.upsertBlock).toHaveBeenCalledWith('cal-1', {
      externalEventId: result.block.externalEventId,
      blockId,
      start: at('2026-10-05T14:00:00Z'),
      end: at('2026-10-05T15:00:00Z'),
    });
    expect(onAvailabilityChange).toHaveBeenCalledWith(OWNER);
  });

  it('answers a retried Idempotency-Key with the same block, without a second event', async () => {
    const { service, google } = setup();
    const body = { startUtc: '2026-10-05T14:00:00Z', endUtc: '2026-10-05T15:00:00Z' };

    const first = await service.createBlock(OWNER, body, KEY);
    const again = await service.createBlock(OWNER, body, KEY);

    expect(again).toEqual({ ...first, created: false });
    expect(await google.inspect('jane@example.com')).toHaveLength(1);
  });

  it('is a 409 pointing at Integrations without a destination calendar', async () => {
    const { service } = setup({ repo: { destination: vi.fn(() => Promise.resolve(null)) } });

    await expect(
      service.createBlock(
        OWNER,
        { startUtc: '2026-10-05T14:00:00Z', endUtc: '2026-10-05T15:00:00Z' },
        undefined,
      ),
    ).rejects.toMatchObject({ status: 409, message: expect.stringContaining('Integrations') });
  });

  it('refuses a malformed Idempotency-Key', async () => {
    const { service } = setup();

    await expect(
      service.createBlock(
        OWNER,
        { startUtc: '2026-10-05T14:00:00Z', endUtc: '2026-10-05T15:00:00Z' },
        'short',
      ),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('deletes the Google event and the stored row', async () => {
    const externalEventId = `blk${blockIdFor(OWNER, KEY).replaceAll('-', '')}`;
    const findBlock = vi.fn(() =>
      Promise.resolve({
        calendarId: 'cal-1',
        externalEventId,
        start: at('2026-10-05T14:00:00Z'),
        end: at('2026-10-05T15:00:00Z'),
        calendar: destination,
      }),
    );
    const { service, repository, google } = setup({ repo: { findBlock } });
    const { block } = await service.createBlock(
      OWNER,
      { startUtc: '2026-10-05T14:00:00Z', endUtc: '2026-10-05T15:00:00Z' },
      KEY,
    );

    await service.deleteBlock(OWNER, block.externalEventId);

    expect(await google.inspect('jane@example.com')).toEqual([
      expect.objectContaining({ id: block.externalEventId, status: 'cancelled' }),
    ]);
    expect(repository.deleteBlock).toHaveBeenCalledWith('cal-1', block.externalEventId);
  });

  it('is a 404 for a block that is not the owner’s', async () => {
    const { service } = setup();

    await expect(service.deleteBlock(OWNER, 'blkunknown')).rejects.toMatchObject({ status: 404 });
  });
});

describe('quick toggles', () => {
  it('pauses (keeping the first time) and resumes, invalidating each time', async () => {
    const { service, repository, onAvailabilityChange } = setup();

    expect(await service.pause(OWNER)).toEqual({ pausedAt: '2026-10-05T08:00:00Z' });
    expect(repository.pause).toHaveBeenCalledWith(OWNER, at('2026-10-05T08:00:00Z'));
    expect(await service.resume(OWNER)).toEqual({ pausedAt: null });
    expect(onAvailabilityChange).toHaveBeenCalledTimes(2);
  });

  it('closes tomorrow in the owner zone, and is a no-op the second time', async () => {
    const quickBlockDate = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    // 23:30 UTC on the 5th is already the 6th in Kolkata: tomorrow is the 7th.
    const { service, onAvailabilityChange } = setup({
      now: '2026-10-05T23:30:00Z',
      owner: owner({ timeZone: 'Asia/Kolkata' }),
      repo: { quickBlockDate },
    });

    expect(await service.blockTomorrow(OWNER)).toEqual({ created: true, date: '2026-10-07' });
    expect(await service.blockTomorrow(OWNER)).toEqual({ created: false, date: '2026-10-07' });
    expect(quickBlockDate).toHaveBeenCalledWith('schedule-1', '2026-10-07');
    expect(onAvailabilityChange).toHaveBeenCalledTimes(1);
  });

  it('blocks the rest of today from the next quarter hour to the end of working hours', async () => {
    const { service } = setup({ now: '2026-10-05T11:07:00Z' });

    const result = await service.blockRestOfToday(OWNER);

    expect(result).toMatchObject({
      created: true,
      block: { startUtc: '2026-10-05T11:15:00Z', endUtc: '2026-10-05T17:00:00Z' },
    });
  });

  it('ends at 17:00 local on a DST change day (New York, Monday 2 Nov 2026 is after fall-back)', async () => {
    // Sunday 1 Nov 2026 02:00 EDT → 01:00 EST; working hours here include Sunday.
    const ny = owner({
      timeZone: 'America/New_York',
      schedule: {
        id: 'schedule-1',
        timeZone: 'America/New_York',
        rules: [{ weekday: 7, startMinute: 9 * 60, endMinute: 17 * 60 }],
      },
    });
    const { service } = setup({ now: '2026-11-01T15:00:00Z', owner: ny });

    const result = await service.blockRestOfToday(OWNER);

    // 10:00 EST now; 17:00 EST = 22:00 UTC (it would be 21:00 UTC under EDT).
    expect(result.block).toMatchObject({
      startUtc: '2026-11-01T15:00:00Z',
      endUtc: '2026-11-01T22:00:00Z',
    });
  });

  it('is a no-op on a day without working hours, or after they end', async () => {
    const weekend = setup({ now: '2026-10-04T10:00:00Z' }); // Sunday
    const evening = setup({ now: '2026-10-05T17:00:00Z' });

    expect(await weekend.service.blockRestOfToday(OWNER)).toEqual({ created: false });
    expect(await evening.service.blockRestOfToday(OWNER)).toEqual({ created: false });
    expect(evening.repository.upsertBlock).not.toHaveBeenCalled();
  });

  it('honours a custom-hours override for today', async () => {
    const { service } = setup({
      now: '2026-10-05T11:00:00Z',
      repo: {
        overridesOn: vi.fn(() =>
          Promise.resolve([
            {
              date: '2026-10-05',
              unavailable: false,
              ranges: [{ startMinute: 9 * 60, endMinute: 13 * 60 }],
            },
          ]),
        ),
      },
    });

    expect((await service.blockRestOfToday(OWNER)).block?.endUtc).toBe('2026-10-05T13:00:00Z');
  });
});

describe('helpers', () => {
  it('derives a stable, valid uuid per owner and key', () => {
    const id = blockIdFor(OWNER, KEY);

    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(blockIdFor(OWNER, KEY)).toBe(id);
    expect(blockIdFor(OWNER, `${KEY}x`)).not.toBe(id);
  });

  it('rounds up to the quarter hour', () => {
    const quarter = 15 * 60_000;

    expect(roundUp(at('2026-10-05T11:00:00Z'), quarter)).toBe(at('2026-10-05T11:00:00Z'));
    expect(roundUp(at('2026-10-05T11:00:01Z'), quarter)).toBe(at('2026-10-05T11:15:00Z'));
  });
});
