import { defineConfig } from 'eslint/config';
import jsxA11y from 'eslint-plugin-jsx-a11y';
import reactPlugin from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import globals from 'globals';

/**
 * Browser + React rules for the web app and UI packages.
 * @param {string[]} files globs relative to the root eslint config
 */
export function react(files) {
  return defineConfig({
    files,
    extends: [
      reactPlugin.configs.flat.recommended,
      reactPlugin.configs.flat['jsx-runtime'],
      reactHooks.configs.flat.recommended,
      jsxA11y.flatConfigs.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: { globals: globals.browser },
    settings: { react: { version: 'detect' } },
  });
}

/**
 * Plain-JS service workers served as-is from `public/` (Phase 10 M4): service-worker globals
 * (`self`, `clients`, `registration`) instead of the window's.
 * @param {string[]} files globs relative to the root eslint config
 */
export function serviceWorker(files) {
  return defineConfig({ files, languageOptions: { globals: globals.serviceworker } });
}
