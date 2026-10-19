import { describe, expect, it, vi } from 'vitest';

import { fromIsoUtc, parseLocalDate, parseZone, toIsoUtc } from '@scheduler/scheduling';
import { toSettingsRow } from '@scheduler/shared';
import type { EventSettings } from '@scheduler/shared';

import { fixedClock } from '../../../lib/clock';
import { emptyBusySource } from '../busy-source';
import type {
  SlotBooking,
  SlotEventType,
  SlotHoldInterval,
  SlotSchedule,
  SlotsRepository,
} from '../repository';
import { createAvailabilityService } from '../service';

/**
 * Phase 11 M1: durable holds reach the engine as busy intervals (exact ranges, no buffers of their
 * own); the event's buffers apply around them like around any busy time. Loading holds is the
 * slots service's job; the engine stays pure.
 */

const SETTINGS: EventSettings = {
  bufferBeforeMin: 10,
  bufferAfterMin: 5,
  minNoticeMin: 0,
  window: { type: 'INDEFINITE' },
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
  durations: [30, 60],
  defaultDuration: 30,
  weekStart: 'MONDAY',
  secret: false,
  kind: 'ONE_ON_ONE',
  hosts: ['owner-1'],
  settings: toSettingsRow(SETTINGS),
};

/** Monday 09:00–17:00 UTC. */
const SCHEDULE: SlotSchedule = {
  id: 'schedule-1',
  timeZone: 'UTC',
  rules: [{ weekday: 1, startMinute: 540, endMinute: 1020 }],
};

const NOW = fromIsoUtc('2026-10-01T12:00:00Z');
const at = (time: string) => fromIsoUtc(`2026-10-05T${time}:00Z`);
const hold = (id: string, from: string, to: string): SlotHoldInterval => ({
  id,
  start: at(from),
  end: at(to),
});

function repositoryWith(
  holds: SlotHoldInterval[],
  bookings: SlotBooking[] = [],
): SlotsRepository & { findActiveHolds: ReturnType<typeof vi.fn> } {
  return {
    findPublicEventType: vi.fn(() => Promise.resolve(EVENT)),
    findOwnerEventType: vi.fn(() => Promise.resolve(EVENT)),
    findSchedule: vi.fn(() => Promise.resolve(SCHEDULE)),
    findOverrides: vi.fn(() => Promise.resolve([])),
    findActiveBookings: vi.fn(() => Promise.resolve(bookings)),
    findRuleSettings: vi.fn(() => Promise.resolve(null)),
    findDefaultEventType: vi.fn(() => Promise.resolve(EVENT)),
    findActiveHolds: vi.fn(() => Promise.resolve(holds)),
    findOfferedSeats: vi.fn(() => Promise.resolve([])),
  };
}

const service = (repository: SlotsRepository) =>
  createAvailabilityService({
    repository,
    busy: emptyBusySource,
    clock: fixedClock(NOW),
    assertInput: true,
  });

const MONDAY = {
  from: parseLocalDate('2026-10-05'),
  to: parseLocalDate('2026-10-05'),
  tz: parseZone('UTC'),
};

async function offeredStarts(repository: SlotsRepository): Promise<string[]> {
  const { result } = await service(repository).publicSlots('owner', 'intro', MONDAY);
  return result.days.flatMap((day) => day.slots.map((slot) => slot.start));
}

describe('durable holds in the slots service (Phase 11 M1)', () => {
  it('hides held time from the public slots, with the event buffers around it', async () => {
    const starts = await offeredStarts(repositoryWith([hold('h-1', '10:00', '11:00')]));

    // The 09:30 slot would end inside the 5-minute after-buffer, the 11:00 one start inside the
    // 10-minute before-buffer; the held hour itself is gone.
    expect(starts).toContain(toIsoUtc(at('09:00')));
    for (const time of ['09:30', '10:00', '10:30', '11:00']) {
      expect(starts).not.toContain(toIsoUtc(at(time)));
    }
  });

  it('offers every slot when nothing is held', async () => {
    const starts = await offeredStarts(repositoryWith([]));

    expect(starts).toHaveLength(16);
  });

  it('asks for holds active at the service clock (expiry never waits for a job)', async () => {
    const repository = repositoryWith([]);

    await offeredStarts(repository);

    expect(repository.findActiveHolds).toHaveBeenCalledWith('owner-1', expect.any(Object), NOW);
  });

  describe('check', () => {
    it('reports held time as held (not taken, not unavailable)', async () => {
      const repository = repositoryWith([hold('h-1', '10:00', '10:30')]);

      await expect(service(repository).check(EVENT, at('10:00'), 30)).resolves.toBe('held');
    });

    it('treats a slot inside the buffers around a hold as held', async () => {
      const repository = repositoryWith([hold('h-1', '10:00', '10:30')]);

      await expect(service(repository).check(EVENT, at('10:30'), 30)).resolves.toBe('held');
      await expect(service(repository).check(EVENT, at('09:30'), 30)).resolves.toBe('held');
    });

    it('accepts a slot clear of the hold and its buffers', async () => {
      const repository = repositoryWith([hold('h-1', '10:00', '10:30')]);

      await expect(service(repository).check(EVENT, at('11:00'), 30)).resolves.toBe('ok');
    });

    it('lets the booking that consumes a hold through it, and no other hold', async () => {
      const repository = repositoryWith([
        hold('h-1', '10:00', '10:30'),
        hold('h-2', '11:00', '11:30'),
      ]);

      await expect(
        service(repository).check(EVENT, at('10:00'), 30, { excludeHoldId: 'h-1' }),
      ).resolves.toBe('ok');
      await expect(
        service(repository).check(EVENT, at('10:00'), 30, { excludeHoldId: 'h-2' }),
      ).resolves.toBe('held');
      // 10:00–11:00 consumes h-1 but its after-buffer still runs into h-2.
      await expect(
        service(repository).check(EVENT, at('10:00'), 60, { excludeHoldId: 'h-1' }),
      ).resolves.toBe('held');
    });

    it('still reports a booking as taken when a hold also covers the time', async () => {
      const booking: SlotBooking = {
        id: 'b-1',
        start: at('10:00'),
        end: at('10:30'),
        eventTypeId: 'event-1',
        bufferBeforeMin: 0,
        bufferAfterMin: 0,
        seatLimit: null,
        seatsTaken: 0,
      };
      const repository = repositoryWith([hold('h-1', '10:00', '10:30')], [booking]);

      await expect(service(repository).check(EVENT, at('10:00'), 30)).resolves.toBe('taken');
    });
  });

  it('skips held time when offering alternatives', async () => {
    const repository = repositoryWith([hold('h-1', '09:00', '12:00')]);

    const next = await service(repository).nextSlots(EVENT, at('08:00'), 30, 1);

    expect(next.map((slot) => toIsoUtc(slot.start))).toEqual([toIsoUtc(at('12:30'))]);
  });
});
