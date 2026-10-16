import { describe, expect, it } from 'vitest';

import { computeSlots } from '../compute-slots';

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
});
