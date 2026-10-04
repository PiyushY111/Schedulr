import { describe, expect, it } from 'vitest';

import { ownerBookingsQuerySchema, resolveAttentionSchema } from '../owner-bookings';

/** Phase 9 M3: the "Needs attention" filter and the owner's three answers to a flag. */
describe('owner bookings: needs attention', () => {
  it('reads needsAttention from the query string', () => {
    expect(ownerBookingsQuerySchema.parse({ needsAttention: 'true' }).needsAttention).toBe(true);
    expect(ownerBookingsQuerySchema.parse({ needsAttention: 'false' }).needsAttention).toBe(false);
    expect(ownerBookingsQuerySchema.parse({}).needsAttention).toBeUndefined();
    expect(() => ownerBookingsQuerySchema.parse({ needsAttention: 'maybe' })).toThrow();
  });

  it('accepts keep, cancel or dismiss, and nothing else', () => {
    for (const action of ['keep', 'cancel', 'dismiss']) {
      expect(resolveAttentionSchema.parse({ action })).toEqual({ action });
    }
    expect(() => resolveAttentionSchema.parse({ action: 'move' })).toThrow();
    expect(() => resolveAttentionSchema.parse({ action: 'keep', extra: 1 })).toThrow();
  });
});
