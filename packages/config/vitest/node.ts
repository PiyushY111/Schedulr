import { defineConfig, mergeConfig } from 'vitest/config';

type VitestConfig = Parameters<typeof mergeConfig>[1];

export const coverageExclude = [
  '**/src/generated/**',
  '**/*.config.*',
  '**/__tests__/**',
  '**/*.test.{ts,tsx}',
  '**/index.ts',
];

/** Node test preset; packages pass overrides such as globalSetup or coverage thresholds. */
export function defineNodeConfig(overrides: VitestConfig = {}) {
  return mergeConfig(
    defineConfig({
      test: {
        environment: 'node',
        restoreMocks: true,
        // CI runs every package's suite at once with coverage on; the 5s default trips on slow
        // database round-trips and jsdom interactions there, not on real hangs.
        testTimeout: 20_000,
        coverage: {
          provider: 'v8',
          reporter: ['text', 'html', 'lcov'],
          include: ['src/**'],
          exclude: coverageExclude,
        },
      },
    }),
    overrides,
  );
}
