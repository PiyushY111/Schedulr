import { readFileSync } from 'node:fs';

import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import { parseDmarcReport } from '@scheduler/email-engine';
import { truncateAll } from '@scheduler/testing';

import { createMailerRepository } from '../repository';

/** Phase 10 M10 against Postgres: a report is stored once, with its rows. */
let prisma: PrismaClient;
const report = parseDmarcReport(
  readFileSync(
    new URL(
      '../../../../packages/email-engine/src/dmarc/__tests__/fixtures/google.xml',
      import.meta.url,
    ),
    'utf8',
  ),
);

beforeAll(() => {
  prisma = createPrismaClient({ url: inject('databaseUrl') });
});

afterAll(async () => {
  await prisma.$disconnect();
});

beforeEach(async () => {
  await truncateAll(prisma);
});

describe('DMARC report storage', () => {
  it('stores a report with its rows, and a duplicate is a no-op (one row)', async () => {
    const repository = createMailerRepository(prisma);

    expect(await repository.saveDmarcReport(report)).toBe(true);
    expect(await repository.saveDmarcReport(report)).toBe(false);

    expect(await prisma.dmarcReport.count()).toBe(1);
    const rows = await prisma.dmarcRecord.findMany({ orderBy: { count: 'desc' } });
    expect(rows.map((row) => [row.sourceIp, row.count, row.dkimResult, row.spfResult])).toEqual([
      ['203.0.113.10', 42, 'pass', 'pass'],
      ['198.51.100.66', 3, 'fail', 'fail'],
    ]);
  });
});
