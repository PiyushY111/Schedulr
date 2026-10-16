import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient, Prisma } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import { buildEmailMessage, truncateAll } from '@scheduler/testing';

import { createMessagesRepository, messageIdsQuery } from '../messages.repository';
import { createMessagesService } from '../messages.service';

/** Phase 10 M6 against Postgres: keyset paging, combined filters, and the trigram index. */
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

const service = () =>
  createMessagesService({
    repository: createMessagesRepository(prisma),
    enqueueResend: () => Promise.resolve(),
  });

const minute = (n: number) => new Date(Date.UTC(2026, 9, 12, 9, n));

describe('message log over Postgres', () => {
  it('pages newest first, and a page boundary holds while new mail arrives', async () => {
    for (let n = 0; n < 5; n += 1) {
      await prisma.emailMessage.create({
        data: buildEmailMessage({ subject: `Message ${String(n)}`, createdAt: minute(n) }),
      });
    }

    const first = await service().list({ limit: 2 });
    await prisma.emailMessage.create({
      data: buildEmailMessage({ subject: 'Arrived later', createdAt: minute(30) }),
    });
    const second = await service().list({ limit: 2, cursor: first.nextCursor ?? '' });
    const third = await service().list({ limit: 2, cursor: second.nextCursor ?? '' });

    expect(first.items.map((m) => m.subject)).toEqual(['Message 4', 'Message 3']);
    expect(second.items.map((m) => m.subject)).toEqual(['Message 2', 'Message 1']);
    expect(third).toMatchObject({ items: [{ subject: 'Message 0' }], nextCursor: null });
  });

  it('combines status, category, domain and search filters', async () => {
    await prisma.emailMessage.createMany({
      data: [
        buildEmailMessage({
          toEmail: 'sam@gmail.com',
          status: 'BOUNCED',
          subject: 'Reminder: intro',
          category: 'REMINDER',
          templateKey: 'booking.reminder',
        }),
        buildEmailMessage({
          toEmail: 'sam@gmail.com',
          status: 'SENT',
          subject: 'Reminder: intro',
          category: 'REMINDER',
          templateKey: 'booking.reminder',
        }),
        buildEmailMessage({
          toEmail: 'sam@outlook.com',
          status: 'BOUNCED',
          subject: 'Reminder: intro',
          category: 'REMINDER',
          templateKey: 'booking.reminder',
        }),
        buildEmailMessage({
          toEmail: 'sam@gmail.com',
          status: 'BOUNCED',
          subject: 'Confirmed: intro',
        }),
      ],
    });

    const page = await service().list({
      limit: 50,
      status: ['BOUNCED'],
      category: ['REMINDER'],
      domain: 'gmail.com',
      q: 'remind',
    });

    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({
      to: 'sam@gmail.com',
      status: 'BOUNCED',
      category: 'REMINDER',
    });
  });

  it('matches % and _ in a search literally', async () => {
    await prisma.emailMessage.createMany({
      data: [
        buildEmailMessage({ subject: '100% booked' }),
        buildEmailMessage({ subject: '100 booked' }),
      ],
    });

    const page = await service().list({ limit: 50, q: '00%' });

    expect(page.items.map((m) => m.subject)).toEqual(['100% booked']);
  });

  it('searches recipients and subjects through the trigram indexes (10k rows)', async () => {
    await prisma.emailMessage.createMany({
      data: Array.from({ length: 10_000 }, (_, n) =>
        buildEmailMessage({
          toEmail: `guest-${String(n)}@example.test`,
          subject: `Confirmed: meeting ${String(n)}`,
        }),
      ),
    });
    await prisma.$executeRaw`ANALYZE email_messages`;

    // Whether 10k rows are worth an index differs between Postgres versions (18 picks a seq scan),
    // so prove the query *can* use the trigram index: the plan it takes once scans are costly.
    const plan = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL enable_seqscan = off`;
      return tx.$queryRaw<{ 'QUERY PLAN': string }[]>(
        Prisma.sql`EXPLAIN ${messageIdsQuery({ q: 'guest-4242' }, null, 51)}`,
      );
    });

    const text = plan.map((row) => row['QUERY PLAN']).join('\n');
    expect(text).toContain('Bitmap Index Scan on email_messages_to_email_trgm');
  });

  it('returns the timeline in order, and no body once purged', async () => {
    const message = await prisma.emailMessage.create({
      data: buildEmailMessage({
        htmlBody: null,
        textBody: null,
        bodyPurgedAt: minute(59),
        rawHeaders: 'Subject: Hi',
      }),
    });
    await prisma.emailEvent.createMany({
      data: [
        { messageId: message.id, type: 'SENT', createdAt: minute(2) },
        { messageId: message.id, type: 'QUEUED', createdAt: minute(1) },
        { messageId: message.id, type: 'SENDING', createdAt: minute(1) },
      ],
    });

    const detail = await service().detail(message.id);

    expect(detail.events.map((e) => e.type).at(-1)).toBe('SENT');
    expect(detail.events.map((e) => e.at)).toEqual([...detail.events.map((e) => e.at)].sort());
    expect(detail).toMatchObject({
      html: null,
      text: null,
      bodyPurgedAt: minute(59).toISOString(),
      hasHeaders: true,
    });
  });
});
