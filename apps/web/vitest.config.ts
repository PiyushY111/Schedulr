import { defineReactConfig } from '@scheduler/config/vitest/react';

export default defineReactConfig({
  test: {
    setupFiles: ['./src/test/setup.ts'],
    // Whole-app renders take several seconds when the monorepo suite runs in parallel.
    testTimeout: 20_000,
    coverage: {
      exclude: [
        'src/main.tsx',
        'src/index.css',
        'src/test/**',
        '**/.gitkeep',
        '**/*.d.ts',
        'vitest.config.ts',
        'vite.config.ts',
      ],
    },
  },
});
