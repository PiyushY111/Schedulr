import { defineReactConfig } from '@scheduler/config/vitest/react';

export default defineReactConfig({
  test: {
    setupFiles: ['./src/test/setup.ts'],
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
