import { defineNodeConfig } from '@scheduler/config/vitest/node';

export default defineNodeConfig({
  test: {
    // Redis only: one container, no Postgres.
    globalSetup: ['@scheduler/testing/redis-setup'],
    coverage: {
      thresholds: { lines: 80, branches: 80, functions: 80, statements: 80 },
    },
  },
});
