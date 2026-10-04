import { describe, expect, it, vi } from 'vitest';

import { fromIsoUtc, parseLocalDate, parseZone } from '@scheduler/scheduling';
import { toSettingsRow } from '@scheduler/shared';
import type { EventSettings } from '@scheduler/shared';

import { fixedClock } from '../../../lib/clock';
import { NotFoundError, ValidationError } from '../../../lib/errors';
import { emptyBusySource } from '../busy-source';
import { toEngineInput } from '../engine-input';
import type { SlotEventType, SlotSchedule, SlotsRepository } from '../repository';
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
};

const EVENT: SlotEventType = {
  id: 'event-1',
  ownerId: 'owner-1',
  durations: [30, 60],
  defaultDuration: 30,
  weekStart: 'SUNDAY',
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
