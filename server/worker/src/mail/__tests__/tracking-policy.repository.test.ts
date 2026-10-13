import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import { createBooking, createEventType, createOwner, truncateAll } from '@scheduler/testing';

import { createTrackingPolicy } from '../tracking-policy.repository';

/** Phase 10 M8 against real Postgres: whose tracking switches apply to a message. */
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

async function ownerWithTracking(emailTracking: unknown) {
  const { user } = await createOwner(prisma);
  await prisma.notificationPreference.create({
    data: { userId: user.id, channels: {}, emailTracking: emailTracking as object },
  });
  return user;
}

describe('tracking policy', () => {
  it('follows the booking host’s switch for booking mail', async () => {
    const user = await ownerWithTracking({ REMINDER: { tracking: true } });
    const event = await createEventType(prisma, user.id);
    const booking = await createBooking(prisma, { hostId: user.id, eventTypeId: event.id });
    const policy = createTrackingPolicy(prisma);

    const reminder = await policy.isEnabled({
      category: 'REMINDER',
      bookingId: booking.id,
      to: 'sam@example.org',
    });
    const confirmation = await policy.isEnabled({
      category: 'TRANSACTIONAL',
      bookingId: booking.id,
      to: 'sam@example.org',
    });

    expect(reminder).toBe(true);
    expect(confirmation).toBe(false);
  });

  it('follows the addressed owner for mail without a booking (digests)', async () => {
    const user = await ownerWithTracking({ DIGEST: { tracking: true } });

    const enabled = await createTrackingPolicy(prisma).isEnabled({
      category: 'DIGEST',
      to: user.email.toUpperCase(),
    });

    expect(enabled).toBe(true);
  });

  it('is off without a preferences row, an owner or a booking', async () => {
    const { user } = await createOwner(prisma);
    const policy = createTrackingPolicy(prisma);

    expect(await policy.isEnabled({ category: 'DIGEST', to: user.email })).toBe(false);
    expect(await policy.isEnabled({ category: 'DIGEST', to: 'nobody@example.org' })).toBe(false);
    expect(
      await policy.isEnabled({
        category: 'REMINDER',
        bookingId: '00000000-0000-4000-8000-000000000000',
        to: 'sam@example.org',
      }),
    ).toBe(false);
  });
});
