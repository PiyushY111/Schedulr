import { fileURLToPath } from 'node:url';

import { mergeConfig } from 'vitest/config';

import { defineNodeConfig } from './node.ts';

type VitestConfig = Parameters<typeof mergeConfig>[1];

const setupFile = fileURLToPath(new URL('./setup-react.ts', import.meta.url));

/** jsdom preset with jest-dom matchers for React packages. */
export function defineReactConfig(overrides: VitestConfig = {}) {
  return mergeConfig(
    defineNodeConfig({
      test: {
        environment: 'jsdom',
        setupFiles: [setupFile],
      },
    }),
    overrides,
  );
}
