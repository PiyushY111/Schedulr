import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import {
  createBooking,
  createHiddenEventType,
  createOwner,
  createSingleUseLink,
  truncateAll,
} from '@scheduler/testing';

import { createRetireOneOffsRepository } from '../retire-one-offs.repository';

/** Phase 11 M3 against Postgres: only dead, unused one-offs lose their hidden event. */
let prisma: PrismaClient;
let ownerId: string;

const NOW = Date.UTC(2026, 9, 14, 4, 45);
const before = new Date(NOW - 1_000);
const after = new Date(NOW + 86_400_000);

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

async function oneOff(link: Parameters<typeof createSingleUseLink>[2] = {}) {
  const event = await createHiddenEventType(prisma, ownerId);
  await createSingleUseLink(
    prisma,
    { ownerId, eventTypeId: event.id },
    { kind: 'ONE_OFF', ...link },
  );
  return event;
}

const deletedAt = async (id: string) =>
  (await prisma.eventType.findUniqueOrThrow({ where: { id } })).deletedAt;

describe('retireUnused', () => {
  it('retires expired and revoked unused one-offs, keeps live and used ones', async () => {
    const expired = await oneOff({ expiresAt: before });
    const revoked = await oneOff({ revokedAt: before });
    const live = await oneOff({ expiresAt: after });
    const used = await createHiddenEventType(prisma, ownerId);
    const booking = await createBooking(prisma, { hostId: ownerId, eventTypeId: used.id });
    await createSingleUseLink(
      prisma,
      { ownerId, eventTypeId: used.id },
      { kind: 'ONE_OFF', expiresAt: before, usedAt: before, bookingId: booking.id },
    );

    const retired = await createRetireOneOffsRepository(prisma).retireUnused(NOW);

    expect(retired).toBe(2);
    expect(await deletedAt(expired.id)).not.toBeNull();
    expect(await deletedAt(revoked.id)).not.toBeNull();
    expect(await deletedAt(live.id)).toBeNull();
    expect(await deletedAt(used.id)).toBeNull();
  });

  it('leaves hidden events without a link (polls) alone', async () => {
    const poll = await createHiddenEventType(prisma, ownerId);

    await createRetireOneOffsRepository(prisma).retireUnused(NOW);

    expect(await deletedAt(poll.id)).toBeNull();
  });
});
