import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';

import { truncateAll } from '../db';
import { createOwner } from '../factories';
import { createAttendee, createBooking, createQuestion } from '../factories/booking';
import { createEventType } from '../factories/scheduling';

import { CHECK, EXCLUSION, sqlState, UNIQUE } from './sql-state';

let prisma: PrismaClient;
let hostId: string;
let eventTypeId: string;

const at = (time: string) => new Date(`2026-10-05T${time}:00Z`);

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
  ({ id: eventTypeId } = await createEventType(prisma, hostId, {
    kind: 'GROUP',
    settings: { seatLimit: 5 },
  }));
});

const session = (startUtc: string, overrides: Parameters<typeof createBooking>[2] = {}) =>
  createBooking(
    prisma,
    { hostId, eventTypeId },
    { startUtc: at(startUtc), seatLimit: 5, ...overrides },
  );

describe('booking_group_session_uq', () => {
  it('rejects a second active session for the same event and start', async () => {
    await session('10:00');

    // The exclusion constraint would also refuse it; the unique index answers first for sessions
    // of one event, which is what lets a racing first joiner retry and join instead.
    expect([UNIQUE, EXCLUSION]).toContain(await sqlState(session('10:00')));
  });

  it('allows a new session once the old one is cancelled', async () => {
    await session('10:00', { status: 'CANCELLED', cancelledAt: at('09:00'), cancelledBy: 'owner' });

    expect(await sqlState(session('10:00'))).toBeUndefined();
  });

  it('is a partial unique index on sessions only', async () => {
    const [row] = await prisma.$queryRaw<{ definition: string }[]>`
      SELECT pg_get_indexdef(indexrelid) AS definition FROM pg_index
      WHERE indexrelid = 'booking_group_session_uq'::regclass`;

    expect(row?.definition).toContain('(event_type_id, start_utc)');
    expect(row?.definition).toContain('seat_limit IS NOT NULL');
  });
});

describe('bookings seat checks', () => {
  it('rejects more seats taken than the limit', async () => {
    expect(await sqlState(session('10:00', { seatsTaken: 6 }))).toBe(CHECK);
  });

  it('allows a full session', async () => {
    expect(await sqlState(session('10:00', { seatsTaken: 5 }))).toBeUndefined();
  });

  it('rejects a negative count', async () => {
    expect(await sqlState(session('10:00', { seatsTaken: -1 }))).toBe(CHECK);
  });

  it('rejects seats on a booking that is not a session', async () => {
    const write = createBooking(prisma, { hostId, eventTypeId }, { seatsTaken: 1 });

    expect(await sqlState(write)).toBe(CHECK);
  });

  it('refuses an increment past the limit', async () => {
    const full = await session('10:00', { seatsTaken: 5 });

    const write = prisma.booking.update({
      where: { id: full.id },
      data: { seatsTaken: { increment: 1 } },
    });

    expect(await sqlState(write)).toBe(CHECK);
  });

  it('rejects an unknown decider', async () => {
    expect(await sqlState(session('10:00', { decidedBy: 'robot' }))).toBe(CHECK);
  });
});

describe('PENDING bookings hold time', () => {
  it('rejects two overlapping PENDING bookings of one host', async () => {
    await createBooking(
      prisma,
      { hostId, eventTypeId },
      { startUtc: at('10:00'), status: 'PENDING', approvalExpiresAt: at('09:00') },
    );

    const second = createBooking(
      prisma,
      { hostId, eventTypeId },
      { startUtc: at('10:15'), status: 'PENDING', approvalExpiresAt: at('09:00') },
    );

    expect(await sqlState(second)).toBe(EXCLUSION);
  });
});

describe('attendees_booking_email_active', () => {
  it('rejects the same email twice among active attendees', async () => {
    const { id } = await session('10:00');
    await createAttendee(prisma, id, { email: 'ann@example.test' });

    expect(await sqlState(createAttendee(prisma, id, { email: 'ANN@example.test' }))).toBe(UNIQUE);
  });

  it('lets a cancelled attendee join the session again', async () => {
    const { id } = await session('10:00');
    await createAttendee(prisma, id, {
      email: 'ann@example.test',
      status: 'CANCELLED',
      cancelledAt: at('09:00'),
    });

    expect(
      await sqlState(createAttendee(prisma, id, { email: 'ann@example.test' })),
    ).toBeUndefined();
  });

  it('rejects a cancelled attendee without when, and cancellation fields on an active one', async () => {
    const { id } = await session('10:00');

    expect(await sqlState(createAttendee(prisma, id, { status: 'CANCELLED' }))).toBe(CHECK);
    expect(await sqlState(createAttendee(prisma, id, { cancelledAt: at('09:00') }))).toBe(CHECK);
  });
});

describe('event_type_settings seat and approval checks', () => {
  it.each([
    ['a one-seat limit', { seatLimit: 1 }],
    ['a limit over 500', { seatLimit: 501 }],
    ['an approval expiry of 0 hours', { approvalExpiryHours: 0 }],
    ['an approval expiry over a week', { approvalExpiryHours: 169 }],
  ])('rejects %s', async (_label, settings) => {
    expect(await sqlState(createEventType(prisma, hostId, { settings }))).toBe(CHECK);
  });
});

describe('answers_booking_question_attendee', () => {
  it('keeps one answer per question for a one-on-one booking (NULLS NOT DISTINCT)', async () => {
    const booking = await createBooking(prisma, { hostId, eventTypeId }, { startUtc: at('10:00') });
    const { id: questionId } = await createQuestion(prisma, eventTypeId);
    const answer = () =>
      prisma.answer.create({
        data: { bookingId: booking.id, questionId, value: 'x', labelSnapshot: 'Q' },
      });
    await answer();

    expect(await sqlState(answer())).toBe(UNIQUE);
  });

  it('lets every attendee of a session answer the same question', async () => {
    const { id: bookingId } = await session('10:00');
    const { id: questionId } = await createQuestion(prisma, eventTypeId);
    const [ann, bob] = await Promise.all([
      createAttendee(prisma, bookingId),
      createAttendee(prisma, bookingId),
    ]);
    const answer = (attendeeId: string) =>
      prisma.answer.create({
        data: { bookingId, questionId, attendeeId, value: 'x', labelSnapshot: 'Q' },
      });

    expect(await sqlState(answer(ann.id))).toBeUndefined();
    expect(await sqlState(answer(bob.id))).toBeUndefined();
    expect(await sqlState(answer(ann.id))).toBe(UNIQUE);
  });
});
