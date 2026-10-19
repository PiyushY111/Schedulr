import { describe, expect, it } from 'vitest';

import { MINUTE_MS, parseZone } from '../../time';
import { computeSlots } from '../compute-slots';
import { computeCollectiveSlots } from '../multi-host/collective';

import { BENCH_INPUT, BENCH_INPUT_WITH_RULES } from './fixtures/bench-input';

/** 50 ms locally; CI sets BENCH_BUDGET_MS=100 for noisy runners. */
// Test-only knob (the package source never reads env).
// eslint-disable-next-line n/no-process-env
const BUDGET_MS = Number(process.env.BENCH_BUDGET_MS ?? 50);
const WARM_UP = 3;
const RUNS = 20;

const median = (values: readonly number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return ((sorted[RUNS / 2 - 1] ?? 0) + (sorted[RUNS / 2] ?? 0)) / 2;
};

describe('computeSlots performance', () => {
  it(`computes 60 days in under the budget (median of ${String(RUNS)} runs)`, () => {
    for (let i = 0; i < WARM_UP; i += 1) computeSlots(BENCH_INPUT);

    const times = Array.from({ length: RUNS }, () => {
      const started = performance.now();
      computeSlots(BENCH_INPUT);
      return performance.now() - started;
    });

    expect(computeSlots(BENCH_INPUT).length).toBeGreaterThan(500);
    expect(median(times)).toBeLessThan(BUDGET_MS);
  });

  it('stays under the budget with every global rule active (Phase 9)', () => {
    for (let i = 0; i < WARM_UP; i += 1) computeSlots(BENCH_INPUT_WITH_RULES);

    const times = Array.from({ length: RUNS }, () => {
      const started = performance.now();
      computeSlots(BENCH_INPUT_WITH_RULES);
      return performance.now() - started;
    });

    expect(computeSlots(BENCH_INPUT_WITH_RULES).length).toBeGreaterThan(100);
    expect(median(times)).toBeLessThan(BUDGET_MS);
  });

  it('computes a 5-host collective event over 60 days within 5× the budget (Phase 13)', () => {
    const zones = ['America/New_York', 'Europe/London', 'Asia/Kolkata', 'UTC', 'America/Chicago'];
    // Each host: the benchmark host in another zone, its busy time shifted so they all differ.
    const hosts = zones.map((zone, index) => ({
      ...BENCH_INPUT_WITH_RULES,
      hostZone: parseZone(zone),
      weeklyRules: BENCH_INPUT.weeklyRules.map((rule) => ({
        ...rule,
        startMinute: 0,
        endMinute: 1440,
      })),
      busy: BENCH_INPUT.busy.map(({ start, end }) => ({
        start: start + index * 37 * MINUTE_MS,
        end: end + index * 37 * MINUTE_MS,
      })),
    }));
    for (let i = 0; i < WARM_UP; i += 1) computeCollectiveSlots({ hosts });

    const times = Array.from({ length: RUNS }, () => {
      const started = performance.now();
      computeCollectiveSlots({ hosts });
      return performance.now() - started;
    });

    expect(computeCollectiveSlots({ hosts }).length).toBeGreaterThan(100);
    expect(median(times)).toBeLessThan(BUDGET_MS * hosts.length);
  });
});
