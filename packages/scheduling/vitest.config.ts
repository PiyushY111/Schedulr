import { defineNodeConfig } from '@scheduler/config/vitest/node';

// The slot engine is the most correctness-critical code in v1 (Phase 4): 95% everywhere.
export default defineNodeConfig({
  test: {
    coverage: {
      thresholds: { lines: 95, branches: 95, functions: 95, statements: 95 },
    },
  },
});
