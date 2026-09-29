import { defineNodeConfig } from '@scheduler/config/vitest/node';

export default defineNodeConfig({
  test: {
    globalSetup: ['./src/global-setup.ts'],
    coverage: {
      // Container start-up runs in Vitest's globalSetup (main process), which coverage cannot see.
      exclude: ['src/global-setup.ts', 'src/containers.ts'],
      thresholds: { lines: 80, branches: 80, functions: 80, statements: 80 },
    },
  },
});
