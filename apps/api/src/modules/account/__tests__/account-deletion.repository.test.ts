import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import { fromDbInstant } from '@scheduler/scheduling';
import {
  createAttendee,
  createBooking,
  createEventType,
  createOwner,
  createQuestion,
  createSchedule,
  createShareSnippet,
  createSingleUseLink,
  truncateAll,
} from '@scheduler/testing';

import { createAccountDeletionRepository } from '../account-deletion.repository';

/** Multi-user (2026-10-16): deleting an account removes everything it owns, and nothing else. */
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

const NOW = new Date(Date.UTC(2026, 9, 16, 12));
const hours = (offset: number) => new Date(NOW.getTime() + offset * 3_600_000);

/** An owner with the rows whose foreign keys refuse a plain `DELETE FROM users`. */
async function ownerWithHistory(username: string) {
  const { user } = await createOwner(prisma, { username });
  await createSchedule(prisma, user.id, { isDefault: true });
  const eventType = await createEventType(prisma, user.id);
  const question = await createQuestion(prisma, eventType.id, { label: 'Topic' });
  const ids = { hostId: user.id, eventTypeId: eventType.id };
  const first = await createBooking(prisma, ids, {
    startUtc: hours(-48),
    status: 'RESCHEDULED',
  });
  const moved = await createBooking(prisma, ids, {
    startUtc: hours(-24),
    rescheduledFromId: first.id,
  });
  await createAttendee(prisma, moved.id);
  await prisma.answer.create({
    data: { bookingId: moved.id, questionId: question.id, value: 'Hi', labelSnapshot: 'Topic' },
  });
  await createSingleUseLink(prisma, { ownerId: user.id, eventTypeId: eventType.id }).then((link) =>
    prisma.singleUseLink.update({
      where: { id: link.id },
      data: { bookingId: moved.id, usedAt: hours(-25) },
    }),
  );
  await createShareSnippet(prisma, { ownerId: user.id, eventTypeId: eventType.id });
  return { user, eventType };
}

describe('account deletion repository', () => {
  it('deletes the account and all it owns, leaving other accounts untouched', async () => {
    const { user } = await ownerWithHistory('leaving');
    const { user: other } = await ownerWithHistory('staying');
    const repository = createAccountDeletionRepository(prisma);

    await repository.deleteAccount(user.id);

    expect(await prisma.user.findUnique({ where: { id: user.id } })).toBeNull();
    expect(await prisma.booking.count({ where: { hostId: user.id } })).toBe(0);
    expect(await prisma.eventType.count({ where: { ownerId: user.id } })).toBe(0);
    expect(await prisma.booking.count({ where: { hostId: other.id } })).toBe(2);
    expect(await prisma.answer.count()).toBe(1);
    expect(await prisma.singleUseLink.count()).toBe(1);
  });

  it('counts upcoming live bookings only (not past, not cancelled)', async () => {
    const { user, eventType } = await ownerWithHistory('busy');
    const ids = { hostId: user.id, eventTypeId: eventType.id };
    await createBooking(prisma, ids, { startUtc: hours(24) });
    await createBooking(prisma, ids, {
      startUtc: hours(30),
      status: 'CANCELLED',
      cancelledAt: NOW,
      cancelledBy: 'invitee',
    });
    const repository = createAccountDeletionRepository(prisma);

    expect(await repository.countUpcomingBookings(user.id, fromDbInstant(NOW))).toBe(1);
  });
});
