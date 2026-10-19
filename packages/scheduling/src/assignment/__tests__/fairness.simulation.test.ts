import { afterAll, describe, expect, it } from 'vitest';

import { pickHost } from '../pick-host';
import type { HostCandidate } from '../pick-host';

/** Small seeded PRNG (mulberry32): the simulations are reproducible. */
function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

interface SimHost {
  userId: string;
  weight: number;
  /** Free for a booking at minute `slot`? */
  free?: (slot: number) => boolean;
}

/**
 * `count` bookings at distinct slots in a seeded random order; each goes to `pickHost` over the
 * hosts free then. Returns each host's count, and checks no host gets two bookings at one slot.
 */
function simulate(hosts: readonly SimHost[], count: number, seed: number) {
  const next = random(seed);
  const slots = Array.from({ length: count }, (_, index) => index);
  for (let i = slots.length - 1; i > 0; i -= 1) {
    const j = Math.floor(next() * (i + 1));
    [slots[i], slots[j]] = [slots[j] ?? 0, slots[i] ?? 0];
  }
  const counts = new Map(hosts.map((h) => [h.userId, 0]));
  const last = new Map<string, number>();
  const busy = new Map<string, Set<number>>(hosts.map((h) => [h.userId, new Set()]));
  slots.forEach((slot, booking) => {
    const candidates: HostCandidate[] = hosts
      .filter((h) => (h.free?.(slot) ?? true) && !(busy.get(h.userId)?.has(slot) ?? false))
      .map((h) => ({
        userId: h.userId,
        priority: 2,
        weight: h.weight,
        lastAssignedAt: last.get(h.userId) ?? null,
        assignedCount: counts.get(h.userId) ?? 0,
      }));
    const picked = pickHost(candidates);
    if (picked === null) return;
    counts.set(picked, (counts.get(picked) ?? 0) + 1);
    last.set(picked, booking);
    busy.get(picked)?.add(slot);
  });
  return counts;
}

/** Phase 13 M7: every scenario's shares next to its weights, printed once the file has run. */
const report: string[] = [];
const pct = (value: number) => `${(value * 100).toFixed(1)}%`;

function record(scenario: string, counts: Map<string, number>, hosts: readonly SimHost[]) {
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  const weights = hosts.reduce((sum, h) => sum + h.weight, 0);
  const cells = hosts.map(
    (h) =>
      `${h.userId} ${pct((counts.get(h.userId) ?? 0) / total)} (weight ${pct(h.weight / weights)})`,
  );
  report.push(`${scenario.padEnd(34)} ${cells.join('  ')}`);
}

afterAll(() => {
  process.stdout.write(
    `\nRound-robin fairness (share of bookings vs weight share)\n${report.join('\n')}\n`,
  );
});

/** Each host's share of `total` is within ±10% (relative) of its weight share. */
function expectWithinTenPercent(
  counts: Map<string, number>,
  hosts: readonly SimHost[],
  total: number,
) {
  const weights = hosts.reduce((sum, h) => sum + h.weight, 0);
  for (const h of hosts) {
    const share = (counts.get(h.userId) ?? 0) / total;
    const target = h.weight / weights;
    expect(Math.abs(share - target)).toBeLessThanOrEqual(target * 0.1);
  }
}

describe('round-robin fairness (Phase 13 exit criterion)', () => {
  it.each([1, 7, 42])('splits 100 bookings 50/30/20 within ±10% (seed %i)', (seed) => {
    const hosts = [
      { userId: 'a', weight: 50 },
      { userId: 'b', weight: 30 },
      { userId: 'c', weight: 20 },
    ];

    const counts = simulate(hosts, 100, seed);
    record(`50/30/20, 100 bookings, seed ${String(seed)}`, counts, hosts);

    expect([...counts.values()].reduce((a, b) => a + b, 0)).toBe(100);
    expectWithinTenPercent(counts, hosts, 100);
  });

  it('splits 100 bookings between three equal hosts within ±10%', () => {
    const hosts = [
      { userId: 'a', weight: 100 },
      { userId: 'b', weight: 100 },
      { userId: 'c', weight: 100 },
    ];

    const counts = simulate(hosts, 99, 3);
    record('equal weights, 99 bookings', counts, hosts);

    expectWithinTenPercent(counts, hosts, 99);
  });

  it('with part-time hosts: every booking still gets a free host, shares stay reported', () => {
    const hosts = [
      { userId: 'a', weight: 50, free: (slot: number) => slot % 4 !== 0 },
      { userId: 'b', weight: 30, free: (slot: number) => slot % 3 !== 0 },
      { userId: 'c', weight: 20 },
    ];

    const counts = simulate(hosts, 100, 11);
    record('50/30/20 with part-time a and b', counts, hosts);

    expect([...counts.values()].reduce((a, b) => a + b, 0)).toBe(100);
    // Part-time hosts get less than their weight; nobody is starved.
    for (const value of counts.values()) expect(value).toBeGreaterThan(10);
  });
});
