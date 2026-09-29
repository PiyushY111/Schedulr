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
  );
}

/** Must be the last entry so it can switch off rules that fight Prettier. */
export { prettier };
