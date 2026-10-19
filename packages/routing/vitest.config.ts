import { defineNodeConfig } from '@scheduler/config/vitest/node';

// Routing decides where every invitee goes (Phase 13 M4): 95% everywhere, like the slot engine.
export default defineNodeConfig({
  test: {
    coverage: {
      thresholds: { lines: 95, branches: 95, functions: 95, statements: 95 },
    },
  },
});
