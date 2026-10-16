import { expect, test } from 'vitest';

import { computeSlots } from '../compute-slots';

import { BENCH_INPUT } from './fixtures/bench-input';

// Manual profiling with Vitest's bench fixture: `pnpm --filter @scheduler/scheduling bench`.
// Vitest runs *.bench.ts in its own benchmark project; the budget assertion lives in bench.test.ts.
test('computeSlots: 60 days, New York, 15-minute step', async ({ bench }) => {
  const result = await bench('computeSlots 60 days', () => {
    computeSlots(BENCH_INPUT);
  }).run();

  expect(result).toBeDefined();
});
