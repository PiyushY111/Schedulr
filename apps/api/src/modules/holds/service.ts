import { randomUUID } from 'node:crypto';

import { fromIsoUtc, localDateOf, MINUTE_MS, parseZone, toIsoUtc } from '@scheduler/scheduling';
import { ErrorCode } from '@scheduler/shared';
import type { HoldCreate, HoldView } from '@scheduler/shared';

import type { Clock } from '../../lib/clock';
import { AppError, fieldError, NotFoundError } from '../../lib/errors';
import type { AvailabilityService } from '../availability/service';

import type { HoldRepository } from './repository';

const UTC = parseZone('UTC');

export interface HoldServiceDeps {
  holds: HoldRepository;
  availability: Pick<AvailabilityService, 'publicEventType' | 'publicSlots'>;
  clock: Clock;
  ttlSec: number;
  maxPerHost: number;
}

export const slotTaken = () =>
  new AppError(ErrorCode.SLOT_TAKEN, 409, 'This time is no longer available');
const slotHeld = () =>
  new AppError(ErrorCode.SLOT_HELD, 409, 'Someone is booking this time; try another');

/**
 * Soft holds (decision D4): hide a picked slot from other visitors while the form is filled
 * in. Only a courtesy: the database exclusion constraint is the real guarantee.
 */
export function createHoldService({
  holds,
  availability,
  clock,
  ttlSec,
  maxPerHost,
}: HoldServiceDeps) {
  const ttlMs = ttlSec * 1000;

  /** The slot must be offered right now (before holds: another session's hold is SLOT_HELD). */
  async function assertOffered({ username, eventSlug, startUtc, durationMin }: HoldCreate) {
    const day = localDateOf(fromIsoUtc(startUtc), UTC);
    const { result } = await availability.publicSlots(username, eventSlug, {
      from: day,
      to: day,
      tz: UTC,
      duration: durationMin,
    });
    const wanted = toIsoUtc(fromIsoUtc(startUtc));
    if (!result.days.some((d) => d.slots.some((slot) => slot.start === wanted))) throw slotTaken();
  }

  return {
    async create(input: HoldCreate, sessionId: string): Promise<HoldView> {
      const eventType = await availability.publicEventType(input.username, input.eventSlug);
      if (!eventType.durations.includes(input.durationMin)) {
        throw fieldError(['durationMin'], 'Choose one of the listed durations');
      }
      await assertOffered(input);
      const start = fromIsoUtc(input.startUtc);
      const now = clock.now();
      const holdId = randomUUID();
      // Phase 12: a group slot has many seats; hiding it from everyone for one visitor would be
      // wrong, so nothing is held (the join transaction's seat check decides).
      if (eventType.settings.seatLimit !== null)
        return { holdId, expiresAt: toIsoUtc(now + ttlMs) };
      const outcome = await holds.create(
        {
          holdId,
          hostId: eventType.ownerId,
          sessionId,
          eventTypeId: eventType.id,
          range: { start, end: start + input.durationMin * MINUTE_MS },
        },
        now,
        ttlMs,
        maxPerHost,
      );
      if (outcome === 'HELD') throw slotHeld();
      if (outcome === 'FULL') {
        // Holds are a courtesy: when a host has too many, visitors can still book directly.
        throw new AppError(
          ErrorCode.RATE_LIMITED,
          429,
          'Too many people are booking right now; you can still book this time',
        );
      }
      return { holdId, expiresAt: toIsoUtc(now + ttlMs) };
    },

    async release(holdId: string, sessionId: string): Promise<void> {
      if (!(await holds.release(holdId, sessionId))) throw new NotFoundError('Hold not found');
    },
  };
}

export type HoldService = ReturnType<typeof createHoldService>;
