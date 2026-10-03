import { defineNodeConfig } from '@scheduler/config/vitest/node';

export default defineNodeConfig({
  test: {
    coverage: {
      // Preview-only re-exports and fixtures are exercised by the registry loop, not measured.
      exclude: ['src/fixtures/**'],
      thresholds: { lines: 80, branches: 80, functions: 80, statements: 80 },
    },
  },
});
