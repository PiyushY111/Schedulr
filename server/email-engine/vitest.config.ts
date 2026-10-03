import { defineNodeConfig } from '@scheduler/config/vitest/node';

export default defineNodeConfig({
  test: {
    globalSetup: ['@scheduler/testing/global-setup'],
    // Integration files share one database and truncate it between tests.
    fileParallelism: false,
    coverage: {
      exclude: ['**/__fixtures__/**', '**/__tests__/**'],
      // Phase 7 gate: the engine is held to 90% (Phase 15 raises the rest).
      thresholds: { lines: 90, branches: 90, functions: 90, statements: 90 },
    },
  },
});
