import { readdirSync } from 'node:fs';

import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';

import { createPrismaClient, hasSchemaDrift } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';

import { startPostgres } from '../containers';
import { truncateAll } from '../db';

// Tests that shell out to the Prisma CLI: ~2 s each locally, but 20-30 s on a CI runner that is
// running every package's suite with coverage at once.
const PRISMA_CLI_TIMEOUT_MS = 120_000;

let prisma: PrismaClient;

beforeAll(() => {
  prisma = createPrismaClient({ url: inject('databaseUrl') });
});

afterAll(async () => {
  await prisma.$disconnect();
});

beforeEach(async () => {
  await truncateAll(prisma);
});

/** Every migration folder in packages/db: all of them must be applied. */
const MIGRATIONS = readdirSync(
  new URL('../../../../packages/db/prisma/migrations/', import.meta.url),
  {
    withFileTypes: true,
  },
).filter((entry) => entry.isDirectory()).length;

const migrationCount = async () => {
  const [row] = await prisma.$queryRaw<
    [{ count: bigint }]
  >`SELECT count(*) FROM _prisma_migrations`;
  return Number(row.count);
};

describe('global setup', () => {
  it('applies every migration to the test database', async () => {
    expect(await migrationCount()).toBe(MIGRATIONS);
  });

  it('enables the btree_gist and citext extensions', async () => {
    const rows = await prisma.$queryRaw<{ extname: string }[]>`SELECT extname FROM pg_extension`;

    expect(rows.map((row) => row.extname)).toEqual(
      expect.arrayContaining(['btree_gist', 'citext']),
    );
  });

  it('creates the dead_letter_jobs table', async () => {
    const [row] = await prisma.$queryRaw<
      [{ table: string | null }]
    >`SELECT to_regclass('dead_letter_jobs')::text AS table`;

    expect(row.table).toBe('dead_letter_jobs');
  });
});

describe('truncateAll', () => {
  it('empties application tables but keeps migration history', async () => {
    await prisma.deadLetterJob.create({
      data: {
        queue: 'maintenance',
        jobId: '1',
        name: 'heartbeat',
        data: {},
        failedReason: 'boom',
        stacktrace: [],
        attemptsMade: 5,
      },
    });

    await truncateAll(prisma);

    expect(await prisma.deadLetterJob.count()).toBe(0);
    expect(await migrationCount()).toBe(MIGRATIONS);
  });
});

describe('startPostgres with TEST_DATABASE_URL', { timeout: PRISMA_CLI_TIMEOUT_MS }, () => {
  it('reuses the given database, re-running migrations idempotently, and does not own it', async () => {
    const url = inject('databaseUrl');

    const service = await startPostgres({ TEST_DATABASE_URL: url });
    await service.stop();

    expect(service.url).toBe(url);
    expect(await migrationCount()).toBe(MIGRATIONS);
  });
});

describe('schema drift', { timeout: PRISMA_CLI_TIMEOUT_MS }, () => {
  it('migrations produce exactly the Prisma schema', async () => {
    expect(await hasSchemaDrift(inject('databaseUrl'))).toBe(false);
  });

  it('detects a database that no longer matches the schema', async () => {
    await prisma.$executeRawUnsafe('ALTER TABLE dead_letter_jobs ADD COLUMN drift_probe int');
    try {
      expect(await hasSchemaDrift(inject('databaseUrl'))).toBe(true);
    } finally {
      await prisma.$executeRawUnsafe('ALTER TABLE dead_letter_jobs DROP COLUMN drift_probe');
    }
  });
});
