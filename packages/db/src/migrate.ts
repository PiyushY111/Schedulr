import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const PACKAGE_DIR = fileURLToPath(new URL('..', import.meta.url));

/** `prisma migrate diff --exit-code`: 0 = no difference, 2 = difference, 1 = error. */
const DIFF_EXIT_DRIFT = 2;

const prisma = (args: string[], databaseUrl: string) =>
  execFileAsync('pnpm', ['exec', 'prisma', ...args], {
    cwd: PACKAGE_DIR,
    env: { ...globalThis.process.env, DATABASE_URL: databaseUrl },
  });

/** Applies pending migrations (`prisma migrate deploy`) to the given database. Used by tests and scripts. */
export async function runMigrations(databaseUrl: string): Promise<void> {
  await prisma(['migrate', 'deploy'], databaseUrl);
}

/** True when a migrated database differs from `schema.prisma` (a migration is missing or was hand-edited). */
export async function hasSchemaDrift(databaseUrl: string): Promise<boolean> {
  try {
    await prisma(
      [
        'migrate',
        'diff',
        '--from-config-datasource',
        '--to-schema',
        'prisma/schema.prisma',
        '--exit-code',
      ],
      databaseUrl,
    );
    return false;
  } catch (error) {
    if ((error as { code?: unknown }).code === DIFF_EXIT_DRIFT) return true;
    throw error;
  }
}
