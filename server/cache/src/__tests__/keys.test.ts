import { describe, expect, it } from 'vitest';

import { slotsCacheKey } from '../keys';

const PARTS = {
  ownerId: 'owner-1',
  version: 3,
  eventTypeId: 'event-1',
  duration: 30,
  timeZone: 'UTC',
  from: '2026-10-05',
  to: '2026-10-11',
};

describe('slotsCacheKey', () => {
  it('keeps the public key unchanged', () => {
    expect(slotsCacheKey(PARTS)).toBe('slots:owner-1:v3:event-1:30:UTC:2026-10-05:2026-10-11');
  });

  it('gives a variant (a single-use link, Phase 11) its own key', () => {
    expect(slotsCacheKey({ ...PARTS, variant: 'link:abc' })).toBe(
      'slots:owner-1:v3:event-1:30:UTC:2026-10-05:2026-10-11:link:abc',
    );
  });
});
