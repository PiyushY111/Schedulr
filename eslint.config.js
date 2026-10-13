import { base, prettier } from '@scheduler/config/eslint/base';
import { node } from '@scheduler/config/eslint/node';
import { react, serviceWorker } from '@scheduler/config/eslint/react';
import { defineConfig } from 'eslint/config';

const REACT_FILES = [
  'client/web/**/*.{ts,tsx}',
  'client/ui/**/*.{ts,tsx}',
  'server/email-templates/**/*.{ts,tsx}',
];

const NODE_FILES = [
  'server/**/*.{ts,js}',
  'shared/**/*.{ts,js}',
  'client/ui/**/*.{ts,js}',
  'e2e/**/*.ts',
  '*.{js,mjs,cjs}',
];

export default defineConfig(
  base(import.meta.dirname),
  node(NODE_FILES),
  react(REACT_FILES),
  serviceWorker(['client/web/public/*-sw.js']),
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
