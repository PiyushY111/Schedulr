import { describe, expect, it } from 'vitest';

import { snippetCreateSchema, snippetStateOf } from '../index';

/** Phase 11 M6: the snippet request contract and lifecycle state. */
const EVENT_ID = '7f1c1d7e-2b4a-4f5e-9a6b-1c2d3e4f5a6b';
const slot = (startUtc: string) => ({ startUtc, durationMin: 30 });
const valid = {
  eventTypeId: EVENT_ID,
  slots: [slot('2026-10-20T10:00:00Z'), slot('2026-10-20T11:00:00Z'), slot('2026-10-21T10:00:00Z')],
  timeZone: 'Asia/Kolkata',
};

describe('snippetCreateSchema', () => {
  it('accepts 3 times and defaults hold to off', () => {
    const parsed = snippetCreateSchema.parse(valid);

    expect(parsed.hold).toBe(false);
    expect(parsed.slots).toHaveLength(3);
  });

  it('refuses fewer than 3 or more than 5 times', () => {
    const few = { ...valid, slots: valid.slots.slice(0, 2) };
    const many = {
      ...valid,
      slots: ['10', '11', '12', '13', '14', '15'].map((hour) => slot(`2026-10-20T${hour}:00:00Z`)),
    };

    expect(snippetCreateSchema.safeParse(few).success).toBe(false);
    expect(snippetCreateSchema.safeParse(many).success).toBe(false);
  });

  it('refuses unknown fields, bad instants and unknown zones', () => {
    expect(snippetCreateSchema.safeParse({ ...valid, extra: 1 }).success).toBe(false);
    expect(
      snippetCreateSchema.safeParse({ ...valid, slots: [...valid.slots, slot('tomorrow')] })
        .success,
    ).toBe(false);
    expect(snippetCreateSchema.safeParse({ ...valid, timeZone: 'Mars/Base' }).success).toBe(false);
  });
});

describe('snippetStateOf', () => {
  const base = { revokedAt: null, bookingId: null, expiresAt: 2_000 };

  it('is active until it expires', () => {
    expect(snippetStateOf(base, 1_999)).toBe('active');
    expect(snippetStateOf(base, 2_000)).toBe('expired');
  });

  it('prefers revoked over booked over expired', () => {
    expect(snippetStateOf({ ...base, bookingId: 'b', revokedAt: 1 }, 3_000)).toBe('revoked');
    expect(snippetStateOf({ ...base, bookingId: 'b' }, 3_000)).toBe('booked');
  });
});
