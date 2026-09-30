import { defineNodeConfig } from '@scheduler/config/vitest/node';

export default defineNodeConfig({
  test: {
    globalSetup: ['@scheduler/testing/global-setup'],
    fileParallelism: false,
    coverage: {
      // main.ts is process bootstrap (signals, listen, exit).
      // Process bootstraps (signals, argv, exit); their logic is tested in the modules they call.
      exclude: ['src/main.ts', 'src/cli/fake-booking.ts'],
      thresholds: { lines: 80, branches: 80, functions: 80, statements: 80 },
    },
  },
});
