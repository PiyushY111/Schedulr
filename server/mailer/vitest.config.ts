import { defineNodeConfig } from '@scheduler/config/vitest/node';

export default defineNodeConfig({
  test: {
    globalSetup: ['@scheduler/testing/global-setup'],
    fileParallelism: false,
    coverage: {
      // main.ts and the CLI are process bootstraps; their logic lives in the modules they call.
      exclude: ['src/main.ts', 'src/cli/**'],
      thresholds: { lines: 80, branches: 80, functions: 80, statements: 80 },
    },
  },
});
