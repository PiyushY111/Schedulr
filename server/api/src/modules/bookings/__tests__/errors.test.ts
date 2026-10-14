import { describe, expect, it } from 'vitest';

import type { AppError } from '../../../lib/errors';
import { GlobalRuleError, SlotHeldError, SlotTakenError } from '../booking-db-errors';
import { ownerOverridable, refusalFor, slotHeld, slotTaken } from '../errors';

const NEXT = [{ startUtc: '2026-10-05T11:00:00.000Z', endUtc: '2026-10-05T11:30:00.000Z' }];

describe('refusalFor', () => {
  it('turns a held slot into SlotHeldError (the service adds alternatives, Phase 11 M1)', () => {
    expect(refusalFor('held')).toBeInstanceOf(SlotHeldError);
  });

  it('keeps the earlier outcomes', () => {
    expect(refusalFor('taken')).toBeInstanceOf(SlotTakenError);
    expect(refusalFor({ rule: 'MIN_GAP' })).toBeInstanceOf(GlobalRuleError);
    expect((refusalFor('limit') as AppError).code).toBe('BOOKING_LIMIT_REACHED');
    expect((refusalFor('unavailable') as AppError).code).toBe('SLOT_UNAVAILABLE');
  });
});

describe('slotHeld', () => {
  it('is a 409 SLOT_HELD with the next slots, shaped like SLOT_TAKEN', () => {
    const held = slotHeld(NEXT);
    const taken = slotTaken(NEXT);

    expect([held.status, held.code]).toEqual([409, 'SLOT_HELD']);
    expect(held.details).toEqual({ nextSlots: NEXT });
    expect(held.details).toEqual(taken.details);
  });
});

describe('ownerOverridable', () => {
  it('lets the owner book over a durable hold after a warning (D7)', () => {
    const error = ownerOverridable('held');

    expect([error.status, error.code]).toEqual([409, 'SLOT_UNAVAILABLE']);
    expect(error.details).toEqual({ overridable: true, reason: 'HELD' });
    expect(error.message).toMatch(/held/i);
  });

  it.each([
    ['taken', 'BUSY'],
    ['limit', 'EVENT_LIMIT'],
    ['unavailable', 'OUTSIDE_AVAILABILITY'],
  ] as const)('maps %s to %s', (outcome, reason) => {
    expect(ownerOverridable(outcome).details).toEqual({ overridable: true, reason });
  });
});
