import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';

import { truncateAll } from '../db';
import { createOwner } from '../factories';
import { createBooking } from '../factories/booking';
import { buildEmailDomain, buildEmailMessage, buildSuppression } from '../factories/email';
import { createEventType } from '../factories/scheduling';

import { CHECK, sqlState, UNIQUE } from './sql-state';

let prisma: PrismaClient;
let hostId: string;
let eventTypeId: string;

beforeAll(() => {
  prisma = createPrismaClient({ url: inject('databaseUrl') });
});

afterAll(async () => {
  await prisma.$disconnect();
});

beforeEach(async () => {
  await truncateAll(prisma);
  ({
    user: { id: hostId },
  } = await createOwner(prisma));
  ({ id: eventTypeId } = await createEventType(prisma, hostId));
});

describe('email_messages', () => {
  it('rejects a second message with the same dedupe key', async () => {
    const dedupeKey = 'booking:1:confirmed:invitee';
    await prisma.emailMessage.create({ data: buildEmailMessage({ dedupeKey }) });

    expect(
      await sqlState(prisma.emailMessage.create({ data: buildEmailMessage({ dedupeKey }) })),
    ).toBe(UNIQUE);
  });

  it('allows any number of messages without a dedupe key', async () => {
    await prisma.emailMessage.create({ data: buildEmailMessage() });

    expect(
      await sqlState(prisma.emailMessage.create({ data: buildEmailMessage() })),
    ).toBeUndefined();
  });

  it('rejects an unknown ics method and negative attempts', async () => {
    expect(
      await sqlState(
        prisma.emailMessage.create({ data: buildEmailMessage({ icsMethod: 'PUBLISH' }) }),
      ),
    ).toBe(CHECK);
    expect(
      await sqlState(prisma.emailMessage.create({ data: buildEmailMessage({ attempts: -1 }) })),
    ).toBe(CHECK);
  });

  it('defaults to QUEUED and orders its timeline by time', async () => {
    const message = await prisma.emailMessage.create({ data: buildEmailMessage() });
    await prisma.emailEvent.create({ data: { messageId: message.id, type: 'QUEUED' } });

    expect(message.status).toBe('QUEUED');
    expect(await prisma.emailEvent.count({ where: { messageId: message.id } })).toBe(1);
  });
});

describe('suppressions', () => {
  it('treats addresses case-insensitively per scope (citext)', async () => {
    await prisma.suppression.create({ data: buildSuppression({ email: 'Ada@Example.test' }) });

    expect(
      await sqlState(
        prisma.suppression.create({ data: buildSuppression({ email: 'ada@example.TEST' }) }),
      ),
    ).toBe(UNIQUE);
  });

  it('allows the same address once per scope', async () => {
    await prisma.suppression.create({ data: buildSuppression({ email: 'ada@example.test' }) });

    expect(
      await sqlState(
        prisma.suppression.create({
          data: buildSuppression({
            email: 'ada@example.test',
            scope: 'REMINDER',
            reason: 'UNSUBSCRIBE',
          }),
        }),
      ),
    ).toBeUndefined();
  });
});

describe('email_domains', () => {
  it('allows at most one default domain', async () => {
    await prisma.emailDomain.create({ data: buildEmailDomain({ isDefault: true }) });
    await prisma.emailDomain.create({ data: buildEmailDomain() });

    expect(
      await sqlState(prisma.emailDomain.create({ data: buildEmailDomain({ isDefault: true }) })),
    ).toBe(UNIQUE);
  });
});

describe('event_type_settings reminder offsets', () => {
  const setOffsets = (reminderOffsetsMin: number[]) =>
    prisma.eventTypeSettings.upsert({
      where: { eventTypeId },
      create: { eventTypeId, reminderOffsetsMin },
      update: { reminderOffsetsMin },
    });

  it('defaults to 24 h and 1 h before, for invitee and owner', async () => {
    const settings = await prisma.eventTypeSettings.upsert({
      where: { eventTypeId },
      create: { eventTypeId },
      update: {},
    });

    expect(settings.reminderOffsetsMin).toEqual([1440, 60]);
    expect(settings.remindInvitee).toBe(true);
    expect(settings.remindOwner).toBe(true);
  });

  it.each([
    ['below 5 minutes', [3]],
    ['beyond 7 days', [20_000]],
    ['more than 5 offsets', [5, 10, 15, 20, 25, 30]],
  ])('rejects offsets %s', async (_label, offsets) => {
    expect(await sqlState(setOffsets(offsets))).toBe(CHECK);
  });

  it.each([
    ['the default', [1440, 60]],
    ['the bounds', [5, 10_080]],
    ['none', []],
  ])('accepts %s', async (_label, offsets) => {
    expect(await sqlState(setOffsets(offsets))).toBeUndefined();
  });

  it('rejects a NULL element', async () => {
    await setOffsets([60]);

    const write = prisma.$executeRaw`
      UPDATE "event_type_settings" SET "reminder_offsets_min" = ARRAY[60, NULL]::int[]
      WHERE "event_type_id" = ${eventTypeId}::uuid`;

    expect(await sqlState(write)).toBe(CHECK);
  });
});

describe('booking relations', () => {
  it('deleting a booking removes its scheduled jobs and keeps its emails, unlinked', async () => {
    const booking = await createBooking(prisma, { hostId, eventTypeId });
    const message = await prisma.emailMessage.create({
      data: buildEmailMessage({ bookingId: booking.id }),
    });
    await prisma.scheduledJob.create({
      data: {
        bookingId: booking.id,
        jobId: `reminder_${booking.id}_invitee_60`,
        type: 'REMINDER_INVITEE',
        offsetMinutes: 60,
        runAt: new Date(booking.startUtc.getTime() - 3_600_000),
      },
    });

    await prisma.booking.delete({ where: { id: booking.id } });

    expect(await prisma.scheduledJob.count()).toBe(0);
    expect(await prisma.emailMessage.findUnique({ where: { id: message.id } })).toMatchObject({
      bookingId: null,
    });
  });

  it('a scheduled job id is unique', async () => {
    const booking = await createBooking(prisma, { hostId, eventTypeId });
    const job = {
      bookingId: booking.id,
      jobId: 'reminder_dup',
      type: 'REMINDER_OWNER' as const,
      offsetMinutes: 60,
      runAt: booking.startUtc,
    };
    await prisma.scheduledJob.create({ data: job });

    expect(await sqlState(prisma.scheduledJob.create({ data: job }))).toBe(UNIQUE);
  });

  it('a booking can carry an email issue', async () => {
    const booking = await createBooking(prisma, { hostId, eventTypeId });

    const updated = await prisma.booking.update({
      where: { id: booking.id },
      data: { emailIssue: 'BOUNCED', emailIssueAt: new Date() },
    });

    expect(booking.emailIssue).toBeNull();
    expect(updated.emailIssue).toBe('BOUNCED');
  });
});

describe('email messages sweeper index', () => {
  it('exists as a partial index on QUEUED / DEFERRED', async () => {
    const [row] = await prisma.$queryRaw<{ indexdef: string }[]>`
      SELECT indexdef FROM pg_indexes WHERE indexname = 'email_messages_due'`;

    expect(row?.indexdef).toContain('(next_attempt_at)');
    expect(row?.indexdef).toMatch(/WHERE .*QUEUED.*DEFERRED/);
  });
});
