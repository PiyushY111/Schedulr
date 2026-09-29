import { defineConfig } from 'eslint/config';
import n from 'eslint-plugin-n';
import globals from 'globals';

/** Only packages/shared/src/env may read process.env; config files are tooling. */
const PROCESS_ENV_ALLOWED = ['packages/shared/src/env/**', '**/*.config.{js,mjs,cjs,ts}'];

/**
 * Node runtime rules for API, worker, mailer and non-UI packages.
 * @param {string[]} files globs relative to the root eslint config
 */
export function node(files) {
  return defineConfig(
    {
      files,
      languageOptions: { globals: globals.node },
      plugins: { n },
      rules: {
        'n/no-process-env': 'error',
      },
    },
    {
      files: PROCESS_ENV_ALLOWED,
      rules: { 'n/no-process-env': 'off' },
    },
  );
}
