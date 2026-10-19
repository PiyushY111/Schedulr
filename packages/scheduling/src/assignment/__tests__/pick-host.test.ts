import { describe, expect, it } from 'vitest';

import { pickHost } from '../pick-host';
import type { HostCandidate } from '../pick-host';

const host = (userId: string, overrides: Partial<HostCandidate> = {}): HostCandidate => ({
  userId,
  priority: 2,
  weight: 100,
  lastAssignedAt: null,
  assignedCount: 0,
  ...overrides,
});

describe('pickHost', () => {
  it('returns null when nobody is free', () => {
    expect(pickHost([])).toBeNull();
  });

  it('only considers the highest priority present (3 > 2 > 1)', () => {
    const picked = pickHost([
      host('a', { priority: 2, assignedCount: 0 }),
      host('b', { priority: 3, assignedCount: 50 }),
      host('c', { priority: 1 }),
    ]);

    expect(picked).toBe('b');
  });

  it('falls to a lower priority only when no higher one is free', () => {
    expect(
      pickHost([host('a', { priority: 1 }), host('c', { priority: 1, assignedCount: 3 })]),
    ).toBe('a');
  });

  it('picks the largest fairness deficit by weight', () => {
    // Σweight 300, Σassigned 9 → expected (×10): a 5, b 3.33, c 1.67 → deficits 1, 0.33, 0.67.
    const picked = pickHost([
      host('a', { weight: 150, assignedCount: 4 }),
      host('b', { weight: 100, assignedCount: 3 }),
      host('c', { weight: 50, assignedCount: 1 }),
    ]);

    expect(picked).toBe('a');
  });

  it('breaks a deficit tie by least recently assigned, never-assigned first', () => {
    const picked = pickHost([
      host('a', { lastAssignedAt: 2_000 }),
      host('b', { lastAssignedAt: null }),
      host('c', { lastAssignedAt: 1_000 }),
    ]);

    expect(picked).toBe('b');
    expect(
      pickHost([host('a', { lastAssignedAt: 2_000 }), host('c', { lastAssignedAt: 1_000 })]),
    ).toBe('c');
  });

  it('is deterministic: a full tie goes to the smallest user id, whatever the order', () => {
    expect(pickHost([host('m'), host('b'), host('x')])).toBe('b');
    expect(pickHost([host('x'), host('m'), host('b')])).toBe('b');
  });
});
