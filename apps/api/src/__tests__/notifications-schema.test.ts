import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import {
  buildBookingFeedback,
  buildDkimKey,
  buildEmailDomain,
  buildNotificationTemplate,
  createBooking,
  createEventType,
  createOwner,
  truncateAll,
} from '@scheduler/testing';

/** Phase 10 M0 against real Postgres: the raw constraints Prisma cannot express. */
let prisma: PrismaClient;
let ownerId: string;

beforeAll(() => {
  prisma = createPrismaClient({ url: inject('databaseUrl') });
});

afterAll(async () => {
  await prisma.$disconnect();
});

beforeEach(async () => {
  await truncateAll(prisma);
  ({
    user: { id: ownerId },
  } = await createOwner(prisma));
});

describe('notification templates', () => {
  it('refuses a second global template for the same trigger and audience', async () => {
    await prisma.notificationTemplate.create({ data: buildNotificationTemplate(ownerId) });

    await expect(
      prisma.notificationTemplate.create({ data: buildNotificationTemplate(ownerId) }),
    ).rejects.toThrow();
  });

  it('lets a global and an event-specific template coexist, but only one per event', async () => {
    const event = await createEventType(prisma, ownerId);
    await prisma.notificationTemplate.create({ data: buildNotificationTemplate(ownerId) });
    await prisma.notificationTemplate.create({
      data: buildNotificationTemplate(ownerId, { eventTypeId: event.id }),
    });

    await expect(
      prisma.notificationTemplate.create({
        data: buildNotificationTemplate(ownerId, { eventTypeId: event.id }),
      }),
    ).rejects.toThrow();
    expect(await prisma.notificationTemplate.count()).toBe(2);
  });

  it('refuses a body over 20 000 characters', async () => {
    await expect(
      prisma.notificationTemplate.create({
        data: buildNotificationTemplate(ownerId, { body: 'x'.repeat(20_001) }),
      }),
    ).rejects.toThrow();
  });
});

describe('booking feedback', () => {
  it('refuses a rating outside 1–5', async () => {
    const event = await createEventType(prisma, ownerId);
    const booking = await createBooking(prisma, { hostId: ownerId, eventTypeId: event.id });

    await expect(
      prisma.bookingFeedback.create({ data: buildBookingFeedback(booking.id, { rating: 6 }) }),
    ).rejects.toThrow();
    await expect(
      prisma.bookingFeedback.create({ data: buildBookingFeedback(booking.id, { rating: 0 }) }),
    ).rejects.toThrow();
  });
});

describe('DKIM keys', () => {
  it('allows only one ACTIVE key per domain', async () => {
    const domain = await prisma.emailDomain.create({ data: buildEmailDomain() });
    await prisma.dkimKey.create({ data: buildDkimKey(domain.id, { status: 'ACTIVE' }) });
    await prisma.dkimKey.create({ data: buildDkimKey(domain.id, { status: 'PENDING_DNS' }) });

    await expect(
      prisma.dkimKey.create({ data: buildDkimKey(domain.id, { status: 'ACTIVE' }) }),
    ).rejects.toThrow();
  });

  it('copies each domain key into DkimKey idempotently (the migration statement, run twice)', async () => {
    const domain = await prisma.emailDomain.create({ data: buildEmailDomain() });
    const migration = readFileSync(
      fileURLToPath(
        new URL(
          '../../../../packages/db/prisma/migrations/20261013120001_notifications_constraints/migration.sql',
          import.meta.url,
        ),
      ),
      'utf8',
    );
    const copy = migration.slice(migration.indexOf('INSERT INTO "dkim_keys"'));

    await prisma.$executeRawUnsafe(copy);
    await prisma.$executeRawUnsafe(copy);

    const keys = await prisma.dkimKey.findMany({ where: { domainId: domain.id } });
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatchObject({
      selector: domain.dkimSelector,
      publicKey: domain.dkimPublicKey,
      encryptedPrivateKey: domain.encryptedDkimKey,
      status: 'ACTIVE',
    });
  });
});

describe('event type follow-up settings', () => {
  it('refuses an external feedback mode without an https URL', async () => {
    const event = await createEventType(prisma, ownerId);

    await expect(
      prisma.eventTypeSettings.create({
        data: { eventTypeId: event.id, feedbackMode: 'EXTERNAL' },
      }),
    ).rejects.toThrow();
    await expect(
      prisma.eventTypeSettings.create({
        data: {
          eventTypeId: event.id,
          feedbackMode: 'EXTERNAL',
          feedbackUrl: 'http://forms.example.test',
        },
      }),
    ).rejects.toThrow();
  });

  it('refuses a follow-up more than 7 days after the meeting', async () => {
    const event = await createEventType(prisma, ownerId);

    await expect(
      prisma.eventTypeSettings.create({
        data: { eventTypeId: event.id, followUpOffsetMin: 10_081 },
      }),
    ).rejects.toThrow();
  });
});
