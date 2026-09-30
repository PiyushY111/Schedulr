import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import prettier from 'eslint-config-prettier';
import { createTypeScriptImportResolver } from 'eslint-import-resolver-typescript';
import importX from 'eslint-plugin-import-x';
import tseslint from 'typescript-eslint';

const JS_FILES = ['**/*.{js,mjs,cjs}'];

/** Ignored everywhere; `.claude/` holds tooling unrelated to the app. */
export const ignores = globalIgnores([
  '.claude/**',
  '**/node_modules/**',
  '**/dist/**',
  '**/coverage/**',
  '**/.turbo/**',
  '**/src/generated/**',
]);

/** Phase 1–3 files that predate the raw-time rule. */
const LEGACY_RAW_TIME_FILES = [
  'server/api/src/lib/media/fake-media.ts',
  'server/api/src/modules/account/account.service.ts',
  'server/api/src/modules/auth/google/google-auth.service.ts',
  'server/api/src/modules/avatar/avatar.service.ts',
  'server/api/src/modules/event-types/event-settings.service.ts',
  'server/api/src/modules/event-types/event-types.repository.ts',
  'server/api/src/modules/schedules/overrides.service.ts',
  'server/api/src/modules/schedules/schedules.repository.ts',
  'server/api/src/modules/sessions/session.service.ts',
  'server/api/src/modules/verification/verification.service.ts',
  'client/web/src/features/availability/lib/calendar.ts',
  'client/web/src/features/availability/lib/rules-form.ts',
  'client/web/src/features/settings/components/sessions-list.tsx',
  'client/web/src/routes/owner/settings/preferences.tsx',
  'server/worker/src/dead-letter.ts',
  'server/worker/src/processors/maintenance.ts',
  'server/db/src/iso-date.ts',
  'server/integrations/src/google-identity/client.ts',
  'shared/shared/src/calendar-date.ts',
  'shared/shared/src/schemas/common.ts',
];

const TIME_HELPERS = 'Use @scheduler/scheduling time helpers';

/**
 * Phase 4: zone math lives in one DST-safe place. Raw `Date` construction/parsing and direct Luxon
 * imports are banned outside `server/scheduling/src/time`; the clock is read only through
 * `<server|client>/<app>/src/lib/clock.ts`, which apps inject as a dependency.
 */
const rawTimeRules = [
  {
    files: ['**/*.{ts,tsx}'],
    rules: {
      'no-restricted-syntax': [
        'error',
        { selector: "NewExpression[callee.name='Date']", message: TIME_HELPERS },
        {
          selector: "CallExpression[callee.object.name='Date'][callee.property.name='parse']",
          message: TIME_HELPERS,
        },
      ],
      'no-restricted-imports': [
        'error',
        { name: 'luxon', message: 'Import time helpers from @scheduler/scheduling' },
      ],
      'no-restricted-properties': [
        'error',
        { object: 'Date', property: 'now', message: 'Read the time from the injected clock' },
      ],
    },
  },
  {
    files: ['**/src/lib/clock.ts'],
    rules: { 'no-restricted-properties': 'off' },
  },
  {
    // The time module itself, config files, test code, and the Phase 1–3 files that predate the
    // rule (to move onto the time helpers and injected clock as they are next touched).
    files: [
      'server/scheduling/src/time/**',
      '**/*.config.*',
      'shared/testing/**',
      '**/__tests__/**',
      '**/*.test.{ts,tsx}',
      ...LEGACY_RAW_TIME_FILES,
    ],
    rules: {
      'no-restricted-syntax': 'off',
      'no-restricted-imports': 'off',
      'no-restricted-properties': 'off',
    },
  },
];

/**
 * Rules shared by every TypeScript/JavaScript file in the repo.
 * @param {string} tsconfigRootDir absolute path used by typed linting
 */
export function base(tsconfigRootDir) {
  return defineConfig(
    ignores,
    js.configs.recommended,
    tseslint.configs.strictTypeChecked,
    tseslint.configs.stylisticTypeChecked,
    importX.flatConfigs.recommended,
    importX.flatConfigs.typescript,
    {
      languageOptions: {
        parserOptions: { projectService: true, tsconfigRootDir },
      },
      settings: {
        'import-x/resolver-next': [createTypeScriptImportResolver({ alwaysTryTypes: true })],
      },
      rules: {
        'no-console': 'error',
        eqeqeq: ['error', 'always'],
        'prefer-const': 'error',
        '@typescript-eslint/consistent-type-imports': 'error',
        '@typescript-eslint/no-unused-vars': [
          'error',
          { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
        ],
        // TypeScript already resolves imports; these duplicate that work and are slow.
        'import-x/no-unresolved': 'off',
        'import-x/no-named-as-default': 'off',
        'import-x/no-named-as-default-member': 'off',
        'import-x/no-cycle': 'warn',
        'import-x/no-duplicates': 'error',
        'import-x/order': [
          'error',
          {
            // Type imports sort with their source module rather than in a separate trailing group.
            groups: ['builtin', 'external', 'internal', 'parent', 'sibling', 'index'],
            pathGroups: [{ pattern: '@scheduler/**', group: 'internal' }],
            // Without this, workspace packages resolve as `external` and the path group never applies.
            pathGroupsExcludedImportTypes: ['builtin'],
            'newlines-between': 'always',
            alphabetize: { order: 'asc', caseInsensitive: true },
          },
        ],
      },
    },
    {
      files: JS_FILES,
      extends: [tseslint.configs.disableTypeChecked],
    },
    {
      // Test doubles and HTTP assertions (e.g. Supertest's `res.body: any`) make these rules noise in tests.
      files: ['**/__tests__/**/*.{ts,tsx}', '**/*.test.{ts,tsx}'],
      rules: {
        '@typescript-eslint/no-unsafe-member-access': 'off',
        '@typescript-eslint/no-unsafe-assignment': 'off',
        '@typescript-eslint/no-unsafe-argument': 'off',
        '@typescript-eslint/no-unsafe-call': 'off',
      },
    },
    ...rawTimeRules,
  );
}

/** Must be the last entry so it can switch off rules that fight Prettier. */
export { prettier };
