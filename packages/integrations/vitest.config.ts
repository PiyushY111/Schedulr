import { defineNodeConfig } from '@scheduler/config/vitest/node';

export default defineNodeConfig({
  test: {
    coverage: {
      // Test infrastructure (MSW Google mock) and recorded payloads, not product code.
      exclude: ['src/testing/**', 'src/**/__fixtures__/**', 'src/**/__tests__/**'],
      thresholds: { lines: 80, branches: 80, functions: 80, statements: 80 },
    },
  },
});
