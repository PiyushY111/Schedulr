import { defineNodeConfig } from '@scheduler/config/vitest/node';

export default defineNodeConfig({
  test: {
    globalSetup: ['@scheduler/testing/global-setup'],
    // DB-backed files share one database and the single-owner index allows one user at a time.
    fileParallelism: false,
    coverage: {
      // server.ts is process bootstrap (signals, listen, exit); its parts are tested via lib/shutdown.ts.
      exclude: ['src/server.ts'],
      thresholds: { lines: 80, branches: 80, functions: 80, statements: 80 },
    },
  },
});
