import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import { buildEmailMessage, truncateAll } from '@scheduler/testing';

import { createEmailRetention } from '../email-retention';
import { createEmailRetentionRepository } from '../email-retention.repository';

/** Phase 10 M8 against Postgres: only old, settled bodies go; everything else stays. */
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

const DAY_MS = 86_400_000;
const NOW = Date.UTC(2026, 9, 14, 3, 30);
const daysAgo = (days: number) => new Date(NOW - days * DAY_MS);
const silent = { info: () => undefined, warn: () => undefined };

const message = (status: 'SENT' | 'BOUNCED' | 'QUEUED' | 'DEFERRED' | 'SENDING', age: number) =>
  prisma.emailMessage.create({
    data: {
      ...buildEmailMessage({ status }),
      htmlBody: '<p>Hi</p>',
      textBody: 'Hi',
      rawHeaders: 'Subject: Hi',
      createdAt: daysAgo(age),
    },
  });

const retention = (retentionDays: number) =>
  createEmailRetention({
    repository: createEmailRetentionRepository(prisma),
    retentionDays,
    clock: { now: () => NOW },
    logger: silent,
  });

describe('email body retention repository', () => {
  it('purges old settled bodies only, and keeps headers, metadata and events', async () => {
    const old = await message('SENT', 31);
    const bounced = await message('BOUNCED', 40);
    const recent = await message('SENT', 29);
    const deferred = await message('DEFERRED', 35);
    const queued = await message('QUEUED', 35);
    await prisma.emailEvent.create({ data: { messageId: old.id, type: 'SENT' } });

    const result = await retention(30).run();

    const rows = await prisma.emailMessage.findMany({
      select: { id: true, htmlBody: true, textBody: true, rawHeaders: true, bodyPurgedAt: true },
    });
    const byId = new Map(rows.map((row) => [row.id, row]));
    expect(result.purged).toBe(2);
    for (const purged of [old, bounced]) {
      expect(byId.get(purged.id)).toMatchObject({
        htmlBody: null,
        textBody: null,
        rawHeaders: 'Subject: Hi',
        bodyPurgedAt: new Date(NOW),
      });
    }
    for (const kept of [recent, deferred, queued]) {
      expect(byId.get(kept.id)).toMatchObject({ htmlBody: '<p>Hi</p>', bodyPurgedAt: null });
    }
    expect(await prisma.emailEvent.count({ where: { messageId: old.id } })).toBe(1);
  });

  it('does not purge a message twice', async () => {
    await message('SENT', 31);

    await retention(30).run();
    const again = await retention(30).run();

    expect(again.purged).toBe(0);
  });

  it('with 0 days drops every settled body, but never one still being delivered', async () => {
    // A minute old: the cutoff is strict (`created_at < now − days`), and the nightly run always
    // comes after the send.
    const ONE_MINUTE_IN_DAYS = 1 / (24 * 60);
    const sent = await message('SENT', ONE_MINUTE_IN_DAYS);
    const sending = await message('SENDING', ONE_MINUTE_IN_DAYS);

    await retention(0).run();

    const rows = await prisma.emailMessage.findMany({ select: { id: true, htmlBody: true } });
    const byId = new Map(rows.map((row) => [row.id, row.htmlBody]));
    expect(byId.get(sent.id)).toBe(null);
    expect(byId.get(sending.id)).toBe('<p>Hi</p>');
  });

  it('works through more than one batch', async () => {
    await prisma.emailMessage.createMany({
      data: Array.from({ length: 1_005 }, () => ({
        ...buildEmailMessage({ status: 'SENT' }),
        htmlBody: '<p>Hi</p>',
        createdAt: daysAgo(60),
      })),
    });

    const result = await retention(30).run();

    expect(result).toMatchObject({ purged: 1_005, batches: 2, complete: true });
  });
});
