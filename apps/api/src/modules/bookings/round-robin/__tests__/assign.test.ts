import { describe, expect, it, vi } from 'vitest';

import { SlotTakenError } from '../../booking-db-errors';
import { assignRoundRobinHost, FAIRNESS_WINDOW_MS, retryingRoundRobin } from '../assign';
import type { RoundRobinTx } from '../round-robin.repository';

const NOW = 100 * FAIRNESS_WINDOW_MS;

function fakeTx(
  assignments: { userId: string; priority?: number; weight?: number }[],
  counts: Record<string, number> = {},
  roundRobinSince: number | null = null,
) {
  const roundRobin = {
    lockAssignments: vi.fn(() =>
      Promise.resolve({
        assignments: assignments.map((a) => ({
          userId: a.userId,
          priority: a.priority ?? 2,
          weight: a.weight ?? 100,
          lastAssignedAt: null,
        })),
        roundRobinSince,
      }),
    ),
    assignedCounts: vi.fn(() => Promise.resolve(new Map(Object.entries(counts)))),
    markAssigned: vi.fn(() => Promise.resolve()),
  };
  return { roundRobin: roundRobin as unknown as RoundRobinTx, mocks: roundRobin };
}

const assign = (tx: ReturnType<typeof fakeTx>, free: string[], excluded: string[] = []) =>
  assignRoundRobinHost(tx, {
    eventTypeId: 'event',
    now: NOW,
    candidates: () => Promise.resolve(free),
    excluded: new Set(excluded),
  });

describe('assignRoundRobinHost', () => {
  it('picks among the free hosts by fairness and records the assignment', async () => {
    const tx = fakeTx([{ userId: 'a' }, { userId: 'b' }], { a: 3, b: 1 });

    expect(await assign(tx, ['a', 'b'])).toBe('b');
    expect(tx.mocks.markAssigned).toHaveBeenCalledWith('event', 'b', NOW);
  });

  it('never picks a busy, excluded or unassigned host', async () => {
    const tx = fakeTx([{ userId: 'a' }, { userId: 'b' }, { userId: 'c' }], { c: 9 });

    expect(await assign(tx, ['a', 'c', 'stranger'], ['a'])).toBe('c');
  });

  it('is 409 SLOT_TAKEN when nobody is left', async () => {
    await expect(assign(fakeTx([{ userId: 'a' }]), ['a'], ['a'])).rejects.toBeInstanceOf(
      SlotTakenError,
    );
  });

  it('counts from 30 days back, or from "Reset fairness" when later', async () => {
    const reset = NOW - 1_000;
    const plain = fakeTx([{ userId: 'a' }]);
    const resetTx = fakeTx([{ userId: 'a' }], {}, reset);

    await assign(plain, ['a']);
    await assign(resetTx, ['a']);

    expect(plain.mocks.assignedCounts).toHaveBeenCalledWith('event', NOW - FAIRNESS_WINDOW_MS);
    expect(resetTx.mocks.assignedCounts).toHaveBeenCalledWith('event', reset);
  });
});

describe('retryingRoundRobin (D5)', () => {
  it('retries without the host the exclusion constraint refused: the next host gets it', async () => {
    const seen: string[][] = [];

    const result = await retryingRoundRobin((excluded, assigned) => {
      seen.push([...excluded]);
      assigned.id = excluded.has('a') ? 'b' : 'a';
      if (assigned.id === 'a') return Promise.reject(new SlotTakenError());
      return Promise.resolve(assigned.id);
    });

    expect(result).toBe('b');
    expect(seen).toEqual([[], ['a']]);
  });

  it('gives up after 3 retries', async () => {
    const attempt = vi.fn((_excluded: ReadonlySet<string>, assigned: { id: string | null }) => {
      assigned.id = `host-${String(attempt.mock.calls.length)}`;
      return Promise.reject(new SlotTakenError());
    });

    await expect(retryingRoundRobin(attempt)).rejects.toBeInstanceOf(SlotTakenError);
    expect(attempt).toHaveBeenCalledTimes(4);
  });

  it('never retries a one-host booking or another error', async () => {
    const once = vi.fn(() => Promise.reject(new SlotTakenError()));
    const boom = vi.fn((_e: ReadonlySet<string>, assigned: { id: string | null }) => {
      assigned.id = 'a';
      return Promise.reject(new Error('boom'));
    });

    await expect(retryingRoundRobin(once)).rejects.toBeInstanceOf(SlotTakenError);
    await expect(retryingRoundRobin(boom)).rejects.toThrow('boom');
    expect(once).toHaveBeenCalledTimes(1);
    expect(boom).toHaveBeenCalledTimes(1);
  });
});
