import { base, prettier } from '@scheduler/config/eslint/base';
import { node } from '@scheduler/config/eslint/node';
import { react } from '@scheduler/config/eslint/react';
import { defineConfig } from 'eslint/config';

const REACT_FILES = [
  'apps/web/**/*.{ts,tsx}',
  'packages/ui/**/*.{ts,tsx}',
  'packages/email-templates/**/*.{ts,tsx}',
];

const NODE_FILES = [
  'apps/api/**/*.ts',
  'apps/worker/**/*.ts',
  'apps/mailer/**/*.ts',
  'packages/**/*.{ts,js}',
  'e2e/**/*.ts',
  '*.{js,mjs,cjs}',
];

export default defineConfig(
  base(import.meta.dirname),
  node(NODE_FILES),
  react(REACT_FILES),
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
