import { describe, expect, it, vi } from 'vitest';

import { fromIsoUtc, parseLocalDate, parseZone, toIsoUtc } from '@scheduler/scheduling';
import { toSettingsRow } from '@scheduler/shared';
import type { EventSettings, GlobalRule } from '@scheduler/shared';

import { fixedClock } from '../../../lib/clock';
import { emptyBusySource } from '../busy-source';
import type { SlotsCache } from '../cache';
import type { SlotEventType, SlotRuleSettings, SlotsRepository } from '../repository';
import { createAvailabilityService } from '../service';
import type { LinkScope } from '../service';

/**
 * Phase 11 M2: a single-use link narrows (or, past the rolling window, widens) the dates an event
 * offers, and lets focus blocks be booked (Phase 9 rule). The public page is unchanged.
 */

const SETTINGS: EventSettings = {
  bufferBeforeMin: 0,
  bufferAfterMin: 0,
  minNoticeMin: 0,
  window: { type: 'ROLLING', days: 7, businessDays: false },
  slotStepMin: null,
  dailyLimit: null,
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
  durations: [60],
  defaultDuration: 60,
  weekStart: 'MONDAY',
  secret: false,
  kind: 'ONE_ON_ONE',
  hosts: ['owner-1'],
  settings: toSettingsRow(SETTINGS),
};

/** Thursday 2026-10-01 12:00 UTC; the host works Mon–Fri 09–12 UTC. */
const NOW = fromIsoUtc('2026-10-01T12:00:00Z');
const at = (iso: string) => fromIsoUtc(iso);
const WEEKDAYS = [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute: 540, endMinute: 720 }));

const FOCUS: GlobalRule = {
  type: 'FOCUS_BLOCK',
  config: { weekdays: [1, 2, 3, 4, 5], startMinute: 540, endMinute: 660 },
};

function repository(rules: GlobalRule[] = []): SlotsRepository {
  const settings: SlotRuleSettings = {
    timeZone: 'UTC',
    weekStart: 'MONDAY',
    pausedAt: null,
    rules,
    vacations: [],
  };
  return {
    findPublicEventType: vi.fn(() => Promise.resolve(EVENT)),
    findOwnerEventType: vi.fn(() => Promise.resolve(EVENT)),
    findSchedule: vi.fn(() =>
      Promise.resolve({ id: 'schedule-1', timeZone: 'UTC', rules: WEEKDAYS }),
    ),
    findOverrides: vi.fn(() => Promise.resolve([])),
    findActiveBookings: vi.fn(() => Promise.resolve([])),
    findRuleSettings: vi.fn(() => Promise.resolve(settings)),
    findDefaultEventType: vi.fn(() => Promise.resolve(EVENT)),
    findActiveHolds: vi.fn(() => Promise.resolve([])),
    findOfferedSeats: vi.fn(() => Promise.resolve([])),
  };
}

const service = (repo: SlotsRepository, cache?: SlotsCache) =>
  createAvailabilityService({
    repository: repo,
    busy: emptyBusySource,
    clock: fixedClock(NOW),
    assertInput: true,
    ...(cache === undefined ? {} : { cache }),
  });

const scope = (overrides: Partial<LinkScope> = {}): LinkScope => ({
  id: 'link-1',
  bounds: null,
  windows: null,
  allowFocusBlocks: true,
  ...overrides,
});

const query = (from: string, to: string) => ({
  from: parseLocalDate(from),
  to: parseLocalDate(to),
  tz: parseZone('UTC'),
});

const startsOf = (result: { days: { slots: { start: string }[] }[] }) =>
  result.days.flatMap((day) => day.slots.map((slot) => slot.start));

describe('single-use link scope (Phase 11 M2)', () => {
  it('offers only the link dates, even beyond the event rolling window', async () => {
    const bounds = { start: at('2026-11-02T00:00:00Z'), end: at('2026-11-03T00:00:00Z') };

    const linked = await service(repository()).linkSlots(
      EVENT,
      scope({ bounds }),
      query('2026-11-01', '2026-11-07'),
    );
    const publicSlots = await service(repository()).publicSlots(
      'owner',
      'intro',
      query('2026-11-01', '2026-11-07'),
    );

    expect(startsOf(linked)).toEqual([
      toIsoUtc(at('2026-11-02T09:00:00Z')),
      toIsoUtc(at('2026-11-02T10:00:00Z')),
      toIsoUtc(at('2026-11-02T11:00:00Z')),
    ]);
    expect(startsOf(publicSlots.result)).toEqual([]);
  });

  it('keeps the event window when the link has no dates', async () => {
    const linked = await service(repository()).linkSlots(
      EVENT,
      scope(),
      query('2026-11-01', '2026-11-07'),
    );

    expect(startsOf(linked)).toEqual([]);
  });

  it('lets focus blocks be booked through the link, never on the public page', async () => {
    const repo = repository([FOCUS]);

    const linked = await service(repo).linkSlots(EVENT, scope(), query('2026-10-05', '2026-10-05'));
    const publicSlots = await service(repo).publicSlots(
      'owner',
      'intro',
      query('2026-10-05', '2026-10-05'),
    );

    expect(startsOf(linked)).toContain(toIsoUtc(at('2026-10-05T09:00:00Z')));
    expect(startsOf(publicSlots.result)).toEqual([toIsoUtc(at('2026-10-05T11:00:00Z'))]);
  });

  it('checks a link booking against the link scope', async () => {
    const repo = repository([FOCUS]);
    const bounds = { start: at('2026-10-05T00:00:00Z'), end: at('2026-10-06T00:00:00Z') };
    const linked = scope({ bounds });

    await expect(
      service(repo).check(EVENT, at('2026-10-05T09:00:00Z'), 60, { link: linked }),
    ).resolves.toBe('ok');
    await expect(service(repo).check(EVENT, at('2026-10-05T09:00:00Z'), 60)).resolves.toEqual({
      rule: 'FOCUS_BLOCK',
    });
    await expect(
      service(repo).check(EVENT, at('2026-10-06T09:00:00Z'), 60, { link: linked }),
    ).resolves.toBe('unavailable');
  });

  it('offers alternatives inside the link scope only', async () => {
    const bounds = { start: at('2026-10-05T00:00:00Z'), end: at('2026-10-06T00:00:00Z') };

    const next = await service(repository()).nextSlots(
      EVENT,
      at('2026-10-05T09:30:00Z'),
      60,
      3,
      scope({ bounds }),
    );

    expect(next.map((slot) => toIsoUtc(slot.start))).toEqual([
      toIsoUtc(at('2026-10-05T10:00:00Z')),
      toIsoUtc(at('2026-10-05T11:00:00Z')),
    ]);
  });

  it('caches link slots under their own key', async () => {
    const lookup = vi.fn(() => Promise.resolve({ key: 'k', value: null }));
    const store = vi.fn(() => Promise.resolve());
    const cache: SlotsCache = { lookup, store };

    await service(repository(), cache).linkSlots(EVENT, scope(), query('2026-10-05', '2026-10-05'));

    expect(lookup).toHaveBeenCalledWith(
      expect.objectContaining({ variant: 'link:link-1' }),
      undefined,
    );
    expect(store).toHaveBeenCalledTimes(1);
  });

  describe('one-off windows (Phase 11 M3)', () => {
    const WINDOW = { start: at('2026-10-05T06:00:00Z'), end: at('2026-10-05T08:00:00Z') };
    const windows = [WINDOW];

    it('uses the windows as working hours, past the event window and the weekly rules', async () => {
      const linked = await service(repository()).linkSlots(
        EVENT,
        scope({ windows }),
        query('2026-10-05', '2026-10-05'),
      );

      expect(startsOf(linked)).toEqual([
        toIsoUtc(at('2026-10-05T06:00:00Z')),
        toIsoUtc(at('2026-10-05T07:00:00Z')),
      ]);
    });

    it('subtracts busy time inside a window', async () => {
      const repo = repository();
      repo.findActiveBookings = vi.fn(() =>
        Promise.resolve([
          {
            id: 'b-1',
            start: at('2026-10-05T06:00:00Z'),
            end: at('2026-10-05T07:00:00Z'),
            eventTypeId: 'other',
            bufferBeforeMin: 0,
            bufferAfterMin: 0,
            seatLimit: null,
            seatsTaken: 0,
          },
        ]),
      );

      const free = await service(repo).freeSlotsIn(EVENT, scope({ windows }), WINDOW, 60);

      expect(free.map((slot) => toIsoUtc(slot.start))).toEqual([
        toIsoUtc(at('2026-10-05T07:00:00Z')),
      ]);
    });
  });
});
