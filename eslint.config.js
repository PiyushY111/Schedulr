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
  '*.{js,mjs,cjs}',
];

export default defineConfig(
  base(import.meta.dirname),
  node(NODE_FILES),
  react(REACT_FILES),
  prettier,
);
