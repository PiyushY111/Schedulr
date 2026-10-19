import { defineNodeConfig } from '@scheduler/config/vitest/node';

export default defineNodeConfig({
  define: {
    __APP_ORIGIN__: JSON.stringify('https://app.example.com'),
    __FRAME_ORIGIN__: JSON.stringify('https://embed.app.example.com'),
  },
  test: {
    environment: 'jsdom',
    coverage: { thresholds: { lines: 80, branches: 80, functions: 80, statements: 80 } },
  },
});
