import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import {
  buildNotificationTemplate,
  createBooking,
  createEventType,
  createOwner,
  truncateAll,
} from '@scheduler/testing';

import { createNotificationTemplateRepository } from '../notification-template.repository';

/** Phase 10 M2 against real Postgres: both candidate rows in one query. */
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

const slot = { trigger: 'BOOKING_CONFIRMED', audience: 'INVITEE' } as const;

describe('notification template lookup', () => {
  it('returns the event row and the global row of the booking’s owner', async () => {
    const { user } = await createOwner(prisma);
    const event = await createEventType(prisma, user.id);
    const other = await createEventType(prisma, user.id);
    const booking = await createBooking(prisma, { hostId: user.id, eventTypeId: event.id });
    await prisma.notificationTemplate.createMany({
      data: [
        buildNotificationTemplate(user.id, { subject: 'global' }),
        buildNotificationTemplate(user.id, { eventTypeId: event.id, subject: 'event' }),
        buildNotificationTemplate(user.id, { eventTypeId: other.id, subject: 'other event' }),
        buildNotificationTemplate(user.id, { audience: 'OWNER', subject: 'owner audience' }),
      ],
    });

    const { event: eventRow, global } = await createNotificationTemplateRepository(
      prisma,
    ).candidates(booking.id, slot);

    expect(eventRow?.subject).toBe('event');
    expect(global?.subject).toBe('global');
    expect(typeof global?.updatedAt).toBe('number');
  });

  it('returns nothing for a missing booking or an owner without overrides', async () => {
    const { user } = await createOwner(prisma);
    const event = await createEventType(prisma, user.id);
    const booking = await createBooking(prisma, { hostId: user.id, eventTypeId: event.id });
    const repository = createNotificationTemplateRepository(prisma);

    expect(await repository.candidates(booking.id, slot)).toEqual({ event: null, global: null });
    expect(await repository.candidates('00000000-0000-4000-8000-000000000000', slot)).toEqual({
      event: null,
      global: null,
    });
  });
});
