import { describe, expect, it, vi } from 'vitest';

import { fromIsoUtc, parseLocalDate, parseZone } from '@scheduler/scheduling';
import { toSettingsRow } from '@scheduler/shared';
import type { EventSettings, GlobalRule } from '@scheduler/shared';

import { fixedClock } from '../../../lib/clock';
import { NotFoundError, ValidationError } from '../../../lib/errors';
import { emptyBusySource } from '../busy-source';
import { toEngineInput } from '../engine-input';
import type {
  SlotBooking,
  SlotEventType,
  SlotRuleSettings,
  SlotSchedule,
  SlotsRepository,
} from '../repository';
import { createAvailabilityService } from '../service';

const SETTINGS: EventSettings = {
  bufferBeforeMin: 10,
  bufferAfterMin: 5,
  minNoticeMin: 120,
  window: { type: 'ROLLING', days: 30, businessDays: true },
  slotStepMin: null,
  dailyLimit: 3,
  weeklyLimit: null,
  scheduleId: null,
  guests: { allow: false },
  redirectUrl: null,
  timeZone: { mode: 'INVITEE' },
  reschedulePolicy: {
    rescheduleMinNoticeMin: null,
    cancelMinNoticeMin: null,
    maxReschedules: null,
  },
  reminders: { offsetsMin: [1440, 60], invitee: true, owner: true },
  followUp: { enabled: false, offsetMin: 60, feedback: { mode: 'BUILTIN' } },
  seats: null,
  approval: { required: false, expiryHours: 24 },
  recurring: { enabled: false, allowedFreqs: ['WEEKLY'], maxCount: 6 },
  waitlist: { enabled: false, maxEntries: 20 },
};

const EVENT: SlotEventType = {
  id: 'event-1',
  ownerId: 'owner-1',
  durations: [30, 60],
  defaultDuration: 30,
  weekStart: 'SUNDAY',
  secret: false,
  kind: 'ONE_ON_ONE',
  hosts: ['owner-1'],
  settings: toSettingsRow(SETTINGS),
};

const SCHEDULE: SlotSchedule = {
  id: 'schedule-1',
  timeZone: 'America/New_York',
  rules: [{ weekday: 1, startMinute: 540, endMinute: 1020 }],
};

const NOW = fromIsoUtc('2026-10-01T12:00:00Z');

function stubRepository(overrides: Partial<SlotsRepository> = {}): SlotsRepository {
  return {
    findPublicEventType: vi.fn(() => Promise.resolve(EVENT)),
    findOwnerEventType: vi.fn(() => Promise.resolve(EVENT)),
    findSchedule: vi.fn(() => Promise.resolve(SCHEDULE)),
    findOverrides: vi.fn(() =>
      Promise.resolve([{ date: '2026-10-06', unavailable: true, ranges: [] }]),
    ),
    findActiveBookings: vi.fn(() => Promise.resolve([])),
    findRuleSettings: vi.fn(() => Promise.resolve(null)),
    findDefaultEventType: vi.fn(() => Promise.resolve(EVENT)),
    findActiveHolds: vi.fn(() => Promise.resolve([])),
    findOfferedSeats: vi.fn(() => Promise.resolve([])),
    ...overrides,
  };
}

const QUERY = {
  from: parseLocalDate('2026-10-05'),
  to: parseLocalDate('2026-10-11'),
  tz: parseZone('Asia/Kolkata'),
};

describe('toEngineInput', () => {
  it('maps the stored minutes, zones, window and limits onto the engine input', () => {
    const input = toEngineInput({
      now: NOW,
      range: { start: 1, end: 2 },
      eventType: EVENT,
      schedule: SCHEDULE,
      overrides: [
        { date: '2026-10-06', unavailable: false, ranges: [{ startMinute: 600, endMinute: 660 }] },
      ],
      busy: [],
      duration: 60,
    });

    expect(input).toEqual({
      now: NOW,
      range: { start: 1, end: 2 },
      hostZone: 'America/New_York',
      weeklyRules: [{ weekday: 1, startMinute: 540, endMinute: 1020 }],
      overrides: [
        { date: '2026-10-06', unavailable: false, ranges: [{ startMinute: 600, endMinute: 660 }] },
      ],
      busy: [],
      existingBookingStarts: [],
      settings: {
        durationMin: 60,
        slotStepMin: 60, // no step set → the meeting length
        bufferBeforeMin: 10,
        bufferAfterMin: 5,
        minNoticeMin: 120,
        window: { type: 'rolling', days: 30, businessDaysOnly: true },
        dailyLimit: 3,
        weeklyLimit: null,
        weekStart: 7,
      },
    });
  });

  it.each([
    [
      { type: 'RANGE', start: '2026-10-01', end: '2026-10-31' },
      { type: 'range', start: '2026-10-01', end: '2026-10-31' },
    ],
    [{ type: 'INDEFINITE' }, { type: 'indefinite' }],
  ] as const)('maps the %o window', (window, expected) => {
    const eventType = {
      ...EVENT,
      settings: toSettingsRow({ ...SETTINGS, window, slotStepMin: 15 }),
    };

    const input = toEngineInput({
      now: NOW,
      range: { start: 1, end: 2 },
      eventType,
      schedule: SCHEDULE,
      overrides: [],
      busy: [],
      duration: 30,
    });

    expect(input.settings.window).toEqual(expected);
    expect(input.settings.slotStepMin).toBe(15);
  });
});

describe('availability service', () => {
  const service = (repository: SlotsRepository) =>
    createAvailabilityService({
      repository,
      busy: emptyBusySource,
      clock: fixedClock(NOW),
      assertInput: true,
    });

  it('uses the owner default schedule when the event names none', async () => {
    const repository = stubRepository();

    await service(repository).preview('owner-1', { ...QUERY, eventTypeId: 'event-1' });

    expect(repository.findSchedule).toHaveBeenCalledWith('owner-1', null);
  });

  it('uses the event schedule when one is set', async () => {
    const eventType = { ...EVENT, settings: { ...EVENT.settings, scheduleId: 'schedule-9' } };
    const repository = stubRepository({
      findOwnerEventType: vi.fn(() => Promise.resolve(eventType)),
    });

    await service(repository).preview('owner-1', { ...QUERY, eventTypeId: 'event-1' });

    expect(repository.findSchedule).toHaveBeenCalledWith('owner-1', 'schedule-9');
  });

  it('loads overrides for host dates a day either side of the invitee range', async () => {
    const repository = stubRepository();

    await service(repository).preview('owner-1', { ...QUERY, eventTypeId: 'event-1' });

    // Kolkata 10-05 00:00 is New York 10-04 14:30; Kolkata 10-12 00:00 is New York 10-11 14:30.
    expect(repository.findOverrides).toHaveBeenCalledWith('schedule-1', '2026-10-03', '2026-10-12');
  });

  it('answers with invitee dates, the default duration and no internal fields', async () => {
    const result = await service(stubRepository()).preview('owner-1', {
      ...QUERY,
      eventTypeId: 'event-1',
    });

    expect(result.timeZone).toBe('Asia/Kolkata');
    expect(result.duration).toBe(30);
    // Monday 10-05 in New York is 18:30 IST Monday to 02:30 IST Tuesday; notice and step leave 16 slots.
    expect(result.days.map((d) => d.date)).toEqual(['2026-10-05', '2026-10-06']);
    expect(result.days.flatMap((d) => d.slots)).toHaveLength(16);
    expect(result.days[0]?.slots[0]).toEqual({
      start: '2026-10-05T13:00:00Z',
      end: '2026-10-05T13:30:00Z',
    });
  });

  it('refuses a duration the event does not offer', async () => {
    await expect(
      service(stubRepository()).preview('owner-1', {
        ...QUERY,
        eventTypeId: 'event-1',
        duration: 45,
      }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('is empty when the owner has no schedule at all', async () => {
    const repository = stubRepository({ findSchedule: vi.fn(() => Promise.resolve(null)) });

    const result = await service(repository).preview('owner-1', {
      ...QUERY,
      eventTypeId: 'event-1',
    });

    expect(result.days).toEqual([]);
  });

  it('is 404 for an unknown event, and the public lookup is 404 for a malformed username', async () => {
    const repository = stubRepository({
      findOwnerEventType: vi.fn(() => Promise.resolve(null)),
      findPublicEventType: vi.fn(() => Promise.resolve(null)),
    });

    await expect(
      service(repository).preview('owner-1', { ...QUERY, eventTypeId: 'nope' }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(service(repository).publicEventType('x', 'intro')).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect(repository.findPublicEventType).not.toHaveBeenCalled();
  });
});

describe('availability service: owner-wide rules (Phase 9 M5)', () => {
  const MONDAY_10 = fromIsoUtc('2026-10-05T14:00:00Z'); // 10:00 in New York
  const rulesOf = (
    rules: GlobalRule[],
    extra: Partial<SlotRuleSettings> = {},
  ): SlotRuleSettings => ({
    timeZone: 'America/New_York',
    weekStart: 'MONDAY',
    pausedAt: null,
    rules,
    vacations: [],
    ...extra,
  });
  const otherEventBooking = (id: string, iso: string): SlotBooking => ({
    id,
    start: fromIsoUtc(iso),
    end: fromIsoUtc(iso) + 30 * 60_000,
    eventTypeId: 'event-2',
    bufferBeforeMin: 0,
    bufferAfterMin: 0,
    seatLimit: null,
    seatsTaken: 0,
  });
  const service = (repository: SlotsRepository, globalRulesEnabled?: boolean) =>
    createAvailabilityService({
      repository,
      busy: emptyBusySource,
      clock: fixedClock(NOW),
      assertInput: true,
      ...(globalRulesEnabled === undefined ? {} : { globalRulesEnabled }),
    });
  const preview = (repository: SlotsRepository, enabled?: boolean) =>
    service(repository, enabled).preview('owner-1', { ...QUERY, eventTypeId: 'event-1' });
  const slotCount = (result: Awaited<ReturnType<typeof preview>>) =>
    result.days.flatMap((day) => day.slots).length;

  it('removes the slots a stored rule forbids', async () => {
    const repository = stubRepository({
      findRuleSettings: vi.fn(() =>
        Promise.resolve(rulesOf([{ type: 'MEETING_FREE_WEEKDAYS', config: { weekdays: [1] } }])),
      ),
    });

    expect(slotCount(await preview(repository))).toBe(0);
  });

  it('offers nothing while bookings are paused', async () => {
    const repository = stubRepository({
      findRuleSettings: vi.fn(() =>
        Promise.resolve(rulesOf([], { pausedAt: new Date('2026-09-30T00:00:00Z') })),
      ),
    });

    expect(slotCount(await preview(repository))).toBe(0);
  });

  it('ignores rules when enforcement is off, but still applies vacations', async () => {
    const withRule = stubRepository({
      findRuleSettings: vi.fn(() =>
        Promise.resolve(rulesOf([{ type: 'MEETING_FREE_WEEKDAYS', config: { weekdays: [1] } }])),
      ),
    });
    const onVacation = stubRepository({
      findRuleSettings: vi.fn(() =>
        Promise.resolve(
          rulesOf([], { vacations: [{ startDate: '2026-10-05', endDate: '2026-10-05' }] }),
        ),
      ),
    });

    expect(slotCount(await preview(withRule, false))).toBe(16);
    expect(slotCount(await preview(onVacation, false))).toBe(0);
  });

  it('lets a secret event be booked inside a focus block', async () => {
    const focus: GlobalRule = {
      type: 'FOCUS_BLOCK',
      config: { weekdays: [1], startMinute: 540, endMinute: 1020 },
    };
    const repository = (secret: boolean) =>
      stubRepository({
        findOwnerEventType: vi.fn(() => Promise.resolve({ ...EVENT, secret })),
        findRuleSettings: vi.fn(() => Promise.resolve(rulesOf([focus]))),
      });

    expect(slotCount(await preview(repository(false)))).toBe(0);
    expect(slotCount(await preview(repository(true)))).toBe(16);
  });

  describe('check', () => {
    const fullDay = (bookings: SlotBooking[]) =>
      stubRepository({
        findActiveBookings: vi.fn(() => Promise.resolve(bookings)),
        findRuleSettings: vi.fn(() =>
          Promise.resolve(rulesOf([{ type: 'MAX_MEETINGS_PER_DAY', config: { limit: 1 } }])),
        ),
      });

    it('names the rule that refuses an otherwise free slot', async () => {
      const repository = fullDay([otherEventBooking('b-1', '2026-10-05T18:00:00Z')]);

      await expect(service(repository).check(EVENT, MONDAY_10, 30)).resolves.toEqual({
        rule: 'MAX_MEETINGS_PER_DAY',
      });
    });

    it('accepts the slot when the day has room', async () => {
      await expect(service(fullDay([])).check(EVENT, MONDAY_10, 30)).resolves.toBe('ok');
    });

    it('leaves the booking being rescheduled out of the counts', async () => {
      const repository = fullDay([otherEventBooking('b-1', '2026-10-05T18:00:00Z')]);

      await expect(
        service(repository).check(EVENT, MONDAY_10, 30, { excludeBookingId: 'b-1' }),
      ).resolves.toBe('ok');
    });

    it('still reports a taken slot as taken, not as a rule', async () => {
      const repository = fullDay([
        { ...otherEventBooking('b-1', '2026-10-05T14:00:00Z'), eventTypeId: 'event-1' },
      ]);

      await expect(service(repository).check(EVENT, MONDAY_10, 30)).resolves.toBe('taken');
    });
  });

  describe('owner preview reasons', () => {
    it('explains each day the owner-wide stage emptied', async () => {
      const repository = stubRepository({
        findOverrides: vi.fn(() => Promise.resolve([])),
        findRuleSettings: vi.fn(() =>
          Promise.resolve(
            rulesOf([{ type: 'MEETING_FREE_WEEKDAYS', config: { weekdays: [1] } }], {
              vacations: [{ startDate: '2026-10-12', endDate: '2026-10-12' }],
            }),
          ),
        ),
      });

      const result = await service(repository).preview('owner-1', {
        from: parseLocalDate('2026-10-05'),
        to: parseLocalDate('2026-10-05'),
        tz: parseZone('America/New_York'),
        eventTypeId: 'event-1',
      });

      expect(result.days).toEqual([]);
      expect(result.unavailable).toEqual([{ date: '2026-10-05', reason: 'MEETING_FREE_WEEKDAYS' }]);
    });

    it('names vacation before rules and pause before everything', async () => {
      const query = {
        from: parseLocalDate('2026-10-05'),
        to: parseLocalDate('2026-10-05'),
        tz: parseZone('America/New_York'),
        eventTypeId: 'event-1',
      };
      const rules = [{ type: 'MEETING_FREE_WEEKDAYS' as const, config: { weekdays: [1] } }];
      const vacation = stubRepository({
        findRuleSettings: vi.fn(() =>
          Promise.resolve(
            rulesOf(rules, { vacations: [{ startDate: '2026-10-05', endDate: '2026-10-05' }] }),
          ),
        ),
      });
      const paused = stubRepository({
        findRuleSettings: vi.fn(() =>
          Promise.resolve(rulesOf(rules, { pausedAt: new Date('2026-09-01T00:00:00Z') })),
        ),
      });

      expect((await service(vacation).preview('owner-1', query)).unavailable).toEqual([
        { date: '2026-10-05', reason: 'VACATION' },
      ]);
      expect((await service(paused).preview('owner-1', query)).unavailable).toEqual([
        { date: '2026-10-05', reason: 'PAUSED' },
      ]);
    });

    it('lists no reasons for days that still have slots, and never on public slots', async () => {
      const repository = stubRepository({
        findRuleSettings: vi.fn(() =>
          Promise.resolve(rulesOf([{ type: 'MIN_GAP', config: { minutes: 15 } }])),
        ),
      });

      const owner = await preview(repository);
      const visitor = await service(repository).publicSlots('jane', 'intro', QUERY);

      expect(owner.unavailable).toEqual([]);
      expect(visitor.result).not.toHaveProperty('unavailable');
    });
  });

  it('lets an owner override the rules explicitly ("Book anyway"), but not busy time', async () => {
    const repository = stubRepository({
      findActiveBookings: vi.fn(() =>
        Promise.resolve([otherEventBooking('b-1', '2026-10-05T18:00:00Z')]),
      ),
      findRuleSettings: vi.fn(() =>
        Promise.resolve(rulesOf([{ type: 'MAX_MEETINGS_PER_DAY', config: { limit: 1 } }])),
      ),
    });
    const taken = stubRepository({
      findActiveBookings: vi.fn(() =>
        Promise.resolve([{ ...otherEventBooking('b-1', '2026-10-05T14:00:00Z') }]),
      ),
      findRuleSettings: vi.fn(() => Promise.resolve(rulesOf([]))),
    });

    await expect(
      service(repository).check(EVENT, MONDAY_10, 30, { overrideRules: true }),
    ).resolves.toBe('ok');
    await expect(service(taken).check(EVENT, MONDAY_10, 30, { overrideRules: true })).resolves.toBe(
      'taken',
    );
  });

  describe('previewRule', () => {
    it('counts the default event slots a new rule would remove, per owner-local day', async () => {
      const repository = stubRepository({
        findOverrides: vi.fn(() => Promise.resolve([])),
        findRuleSettings: vi.fn(() => Promise.resolve(rulesOf([]))),
      });

      const result = await service(repository).previewRule('owner-1', {
        type: 'FOCUS_BLOCK',
        config: { weekdays: [1], startMinute: 540, endMinute: 660 },
      });

      // Mondays 10-05 and 10-12 lose 09:00–11:00: four 30-minute slots each.
      expect(result).toEqual({
        eventTypeId: 'event-1',
        removed: 8,
        days: [
          { date: '2026-10-05', removed: 4 },
          { date: '2026-10-12', removed: 4 },
        ],
      });
    });

    it('replaces a stored rule of the same singleton type instead of adding to it', async () => {
      const repository = stubRepository({
        findOverrides: vi.fn(() => Promise.resolve([])),
        findRuleSettings: vi.fn(() =>
          Promise.resolve(rulesOf([{ type: 'MEETING_FREE_WEEKDAYS', config: { weekdays: [1] } }])),
        ),
      });

      // Moving the meeting-free day from Monday to Tuesday frees Mondays: nothing is removed
      // (Tuesday has no working hours).
      const result = await service(repository).previewRule('owner-1', {
        type: 'MEETING_FREE_WEEKDAYS',
        config: { weekdays: [2] },
      });

      expect(result.removed).toBe(0);
    });

    it('reports nothing when the owner has no active event', async () => {
      const repository = stubRepository({
        findDefaultEventType: vi.fn(() => Promise.resolve(null)),
      });

      await expect(
        service(repository).previewRule('owner-1', { type: 'MIN_GAP', config: { minutes: 15 } }),
      ).resolves.toEqual({ eventTypeId: null, removed: 0, days: [] });
    });
  });
});
