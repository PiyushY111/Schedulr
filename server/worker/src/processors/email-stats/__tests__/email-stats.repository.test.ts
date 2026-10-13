import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import { buildEmailMessage, truncateAll } from '@scheduler/testing';

import { createEmailStatsRepository } from '../email-stats.repository';

/** Phase 10 M7 against Postgres: the rollup is idempotent and leaves test mail out. */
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

const at = (iso: string) => new Date(iso);

async function message(
  category: 'TRANSACTIONAL' | 'TEST',
  status: 'SENT' | 'BOUNCED',
  group: string,
) {
  const row = await prisma.emailMessage.create({
    data: buildEmailMessage({ category, status, providerGroup: group }),
  });
  await prisma.emailEvent.createMany({
    data: [
      { messageId: row.id, type: 'QUEUED', createdAt: at('2026-10-12T09:00:00Z') },
      { messageId: row.id, type: 'SENT', createdAt: at('2026-10-12T09:00:05Z') },
      ...(status === 'BOUNCED'
        ? [
            {
              messageId: row.id,
              type: 'BOUNCED_ASYNC' as const,
              detail: { bounce: 'hard' },
              createdAt: at('2026-10-12T09:30:00Z'),
            },
          ]
        : []),
    ],
  });
}

describe('email stats repository', () => {
  it('rolls a day up the same way twice, and leaves test mail out', async () => {
    await message('TRANSACTIONAL', 'SENT', 'gmail');
    await message('TRANSACTIONAL', 'BOUNCED', 'gmail');
    await message('TEST', 'SENT', 'gmail');
    const repository = createEmailStatsRepository(prisma);

    await repository.rollup(['2026-10-12']);
    const first = await prisma.emailDailyStat.findMany();
    await repository.rollup(['2026-10-12']);
    const second = await prisma.emailDailyStat.findMany();

    expect(second).toEqual(first);
    expect(first).toEqual([
      expect.objectContaining({
        providerGroup: 'gmail',
        category: 'TRANSACTIONAL',
        queued: 2,
        sent: 2,
        delivered: 1,
        bounced: 1,
      }),
    ]);
  });

  it('counts hard bounces over the last 24 hours for the bounce-rate rule', async () => {
    await message('TRANSACTIONAL', 'BOUNCED', 'other');
    const repository = createEmailStatsRepository(prisma);

    const signals = await repository.signals(Date.parse('2026-10-12T12:00:00Z'));

    expect(signals).toMatchObject({ sent24h: 1, hardBounces24h: 1 });
  });

  it('counts DMARC DKIM results from our sending IP only (Phase 10 M10)', async () => {
    const report = await prisma.dmarcReport.create({
      data: {
        orgName: 'google.com',
        reportId: 'r1',
        domain: 'example.com',
        beginAt: new Date(),
        endAt: new Date(),
        policy: { p: 'none' },
      },
    });
    await prisma.dmarcRecord.createMany({
      data: [
        {
          reportId: report.id,
          sourceIp: '203.0.113.10',
          count: 98,
          disposition: 'none',
          dkimResult: 'pass',
          spfResult: 'pass',
          headerFrom: 'example.com',
        },
        {
          reportId: report.id,
          sourceIp: '203.0.113.10',
          count: 2,
          disposition: 'none',
          dkimResult: 'fail',
          spfResult: 'pass',
          headerFrom: 'example.com',
        },
        {
          reportId: report.id,
          sourceIp: '198.51.100.66',
          count: 500,
          disposition: 'none',
          dkimResult: 'fail',
          spfResult: 'fail',
          headerFrom: 'example.com',
        },
      ],
    });

    const ours = await createEmailStatsRepository(prisma, ['203.0.113.10']).signals(Date.now());

    expect(ours.dmarcDkim).toEqual({ total: 100, failed: 2 });
  });
});
