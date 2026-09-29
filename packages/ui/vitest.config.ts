import { defineReactConfig } from '@scheduler/config/vitest/react';

export default defineReactConfig({
  test: {
    coverage: {
      exclude: ['src/styles/**', 'src/index.ts', '**/*.d.ts', 'vitest.config.ts'],
    },
  },
});
