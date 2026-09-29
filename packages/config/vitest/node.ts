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
