import { defineReactConfig } from '@scheduler/config/vitest/react';

export default defineReactConfig({
  test: {
    // Radix + user-event interactions under coverage on a busy CI runner can exceed the 5s default.
    testTimeout: 20_000,
    coverage: {
      exclude: ['src/styles/**', 'src/index.ts', '**/*.d.ts', 'vitest.config.ts'],
    },
  },
});
