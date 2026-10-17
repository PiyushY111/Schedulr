import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

import { describe, expect, it } from 'vitest';

import { categoryOf, TEMPLATE_KEYS } from '../index';

const run = promisify(execFile);
const TSX = fileURLToPath(new URL('../../node_modules/.bin/tsx', import.meta.url));
const ENTRY = pathToFileURL(fileURLToPath(new URL('../index.ts', import.meta.url))).href;
// A cold tsx start compiles every template; on a busy CI runner that alone can pass 30s.
const SPAWN_TIMEOUT_MS = 120_000;

/**
 * `pnpm dev` runs the worker and mailer with tsx, which applies a tsconfig's `jsx` setting only to
 * files that tsconfig includes, never to this package's sources. Each .tsx file therefore
 * declares its JSX runtime with an `@jsxRuntime automatic` pragma, or rendering fails with
 * "React is not defined".
 */
describe('rendering under tsx from another project', () => {
  it(
    'renders every template with no tsconfig covering these files',
    { timeout: SPAWN_TIMEOUT_MS },
    async () => {
      const dir = await mkdtemp(join(tmpdir(), 'email-templates-tsx-'));
      try {
        const script = join(dir, 'render-all.mts');
        await writeFile(
          script,
          [
            `const { TEMPLATE_KEYS, categoryOf, fixtures, renderTemplate } = await import(${JSON.stringify(ENTRY)});`,
            'for (const key of TEMPLATE_KEYS) {',
            '  if (categoryOf(key) === null) continue;',
            '  const { subject } = await renderTemplate(key, fixtures[key]);',
            '  process.stdout.write(`${key}: ${subject}\\n`);',
            '}',
          ].join('\n'),
        );

        const { stdout } = await run(TSX, [script], { cwd: dir });

        expect(stdout).toContain('booking.confirmed.owner: ');
        const sendable = TEMPLATE_KEYS.filter((key) => categoryOf(key) !== null);
        expect(stdout.trim().split('\n')).toHaveLength(sendable.length);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  );
});
