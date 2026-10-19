import { defineConfig } from 'eslint/config';

import { base, prettier } from '@scheduler/config/eslint/base';
import { node } from '@scheduler/config/eslint/node';
import { react, serviceWorker } from '@scheduler/config/eslint/react';

const REACT_FILES = [
  'apps/web/**/*.{ts,tsx}',
  // Phase 12 M3: the embed script is browser code too (plain DOM, no React).
  'apps/embed/src/**/*.ts',
  'packages/ui/**/*.{ts,tsx}',
  'packages/email-templates/**/*.{ts,tsx}',
];

const NODE_FILES = [
  'apps/{api,worker,mailer}/**/*.{ts,js}',
  'apps/embed/*.ts',
  'apps/embed/scripts/*.mjs',
  'packages/**/*.{ts,js}',
  'e2e/**/*.ts',
  '*.{js,mjs,cjs}',
];

export default defineConfig(
  base(import.meta.dirname),
  node(NODE_FILES),
  react(REACT_FILES),
  serviceWorker(['apps/web/public/*-sw.js']),
  {
    // The E2E harness is test code: it reads its own env (ports, CI) and makes test data.
    files: ['e2e/**/*.ts'],
    rules: {
      'n/no-process-env': 'off',
      'no-restricted-syntax': 'off',
      'no-restricted-properties': 'off',
    },
  },
  prettier,
);
