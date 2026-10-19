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
  ({ id: eventTypeId } = await createEventType(prisma, hostId));
});

const book = (startUtc: string, overrides: Parameters<typeof createBooking>[2] = {}) =>
  createBooking(prisma, { hostId, eventTypeId }, { startUtc: at(startUtc), ...overrides });

describe('bookings_no_overlap_per_host', () => {
  it('rejects a second active booking overlapping the first (23P01)', async () => {
    await book('10:00');

    expect(await sqlState(book('10:15'))).toBe(EXCLUSION);
    expect(await sqlState(book('09:45'))).toBe(EXCLUSION);
    expect(await sqlState(book('10:00'))).toBe(EXCLUSION);
  });

  it('allows back-to-back meetings (end == start)', async () => {
    await book('10:00');

    expect(await sqlState(book('10:30'))).toBeUndefined();
    expect(await sqlState(book('09:30'))).toBeUndefined();
  });

  it('is scoped per host (a second host cannot exist before Phase 13, so read the definition)', async () => {
    const [row] = await prisma.$queryRaw<{ definition: string }[]>`
      SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint
      WHERE conname = 'bookings_no_overlap_per_host'`;

    expect(row?.definition).toContain('host_id WITH =');
    expect(row?.definition).toContain("tstzrange(start_utc, end_utc, '[)'::text) WITH &&");
    expect(row?.definition).toMatch(/WHERE \(\(?status = ANY/);
  });

  it('never blocks with cancelled or superseded bookings', async () => {
    await book('10:00', { status: 'CANCELLED', cancelledAt: at('09:00'), cancelledBy: 'invitee' });
    await book('10:00', { status: 'RESCHEDULED' });

    expect(await sqlState(book('10:00'))).toBeUndefined();
  });

  it('refuses to revive a cancelled booking into an overlap', async () => {
    const cancelled = await book('10:00', {
      status: 'CANCELLED',
      cancelledAt: at('09:00'),
      cancelledBy: 'owner',
    });
    await book('10:10');

    const revive = prisma.booking.update({
      where: { id: cancelled.id },
      data: { status: 'CONFIRMED', cancelledAt: null, cancelledBy: null },
    });

    expect(await sqlState(revive)).toBe(EXCLUSION);
  });

  it('counts PENDING bookings as blocking (Phase 12 approvals)', async () => {
    await book('10:00', { status: 'PENDING', approvalExpiresAt: at('09:00') });

    expect(await sqlState(book('10:15'))).toBe(EXCLUSION);
  });
});

describe('booking checks', () => {
  it.each([
    ['an end before the start', { endUtc: at('09:00') }],
    ['an end that does not match the duration', { endUtc: at('10:45') }],
    ['a malformed uid', { uid: 'short' }],
    [
      'an unknown canceller',
      { status: 'CANCELLED' as const, cancelledAt: at('09:00'), cancelledBy: 'robot' },
    ],
    ['a cancelled booking without when', { status: 'CANCELLED' as const, cancelledBy: 'owner' }],
    [
      'cancellation fields on an active booking',
      { cancelledAt: at('09:00'), cancelledBy: 'owner' },
    ],
    ['an idempotency key without a request hash', { idempotencyKey: 'k1' }],
    ['version 0', { version: 0 }],
  ])('rejects %s', async (_label, overrides) => {
    expect(await sqlState(book('10:00', overrides))).toBe(CHECK);
  });

  it('keeps idempotency keys unique', async () => {
    await book('10:00', { idempotencyKey: 'key-1', requestHash: 'h' });

    expect(await sqlState(book('11:00', { idempotencyKey: 'key-1', requestHash: 'h' }))).toBe(
      UNIQUE,
    );
  });

  it('keeps one attendee row per email per booking, case-insensitively', async () => {
    const booking = await book('10:00');
    await createAttendee(prisma, booking.id, { email: 'sam@example.com' });

    expect(await sqlState(createAttendee(prisma, booking.id, { email: 'SAM@example.com' }))).toBe(
      UNIQUE,
    );
  });

  it('cascades a booking deletion to attendees, answers, tokens and history', async () => {
    const booking = await book('10:00');
    const question = await createQuestion(prisma, eventTypeId);
    await createAttendee(prisma, booking.id);
    await prisma.answer.create({
      data: {
        bookingId: booking.id,
        questionId: question.id,
        value: 'Hi',
        labelSnapshot: question.label,
      },
    });
    await prisma.bookingToken.create({
      data: {
        bookingId: booking.id,
        purpose: 'MANAGE',
        tokenHash: 'a'.repeat(64),
        expiresAt: at('12:00'),
      },
    });
    await prisma.bookingEvent.create({
      data: { bookingId: booking.id, type: 'CREATED', actor: 'invitee' },
    });

    await prisma.booking.delete({ where: { id: booking.id } });

    expect(
      await Promise.all([
        prisma.attendee.count(),
        prisma.answer.count(),
        prisma.bookingToken.count(),
        prisma.bookingEvent.count(),
      ]),
    ).toEqual([0, 0, 0, 0]);
    expect(await prisma.question.count()).toBe(1);
  });
});

describe('question checks', () => {
  it.each([
    ['a select without options', { type: 'SINGLE_SELECT' as const, options: [] }],
    ['a text question with options', { type: 'SHORT_TEXT' as const, options: ['a'] }],
    ['a blank label', { label: '   ' }],
    ['a negative position', { position: -1 }],
  ])('rejects %s', async (_label, overrides) => {
    expect(await sqlState(createQuestion(prisma, eventTypeId, overrides))).toBe(CHECK);
  });

  it('accepts a select with options', async () => {
    expect(
      await sqlState(
        createQuestion(prisma, eventTypeId, { type: 'MULTI_SELECT', options: ['a', 'b'] }),
      ),
    ).toBeUndefined();
  });
});

describe('history and outbox checks', () => {
  it('only knows owner, invitee and system actors', async () => {
    const booking = await book('10:00');

    expect(
      await sqlState(
        prisma.bookingEvent.create({
          data: { bookingId: booking.id, type: 'CREATED', actor: 'hacker' },
        }),
      ),
    ).toBe(CHECK);
    expect(
      await sqlState(
        prisma.domainEvent.create({
          data: { type: 'booking.created', aggregateId: booking.id, payload: {}, attempts: -1 },
        }),
      ),
    ).toBe(CHECK);
  });
});
