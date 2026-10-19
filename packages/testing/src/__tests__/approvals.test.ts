import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient, decideRequest, overdueRequests } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';

import { truncateAll } from '../db';
import { createOwner } from '../factories';
import { createAttendee, createBooking } from '../factories/booking';
import { createEventType } from '../factories/scheduling';

import { CHECK, sqlState } from './sql-state';

/** Phase 12 M2: `decideRequest` — the one transition approve, decline and expiry all use. */
let prisma: PrismaClient;
let hostId: string;
let eventTypeId: string;

const at = (time: string) => new Date(`2026-10-05T${time}:00Z`);
const NOW = at('08:00');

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

const request = (start = '10:00', expires = '09:00') =>
  createBooking(
    prisma,
    { hostId, eventTypeId },
    { startUtc: at(start), status: 'PENDING', approvalExpiresAt: at(expires) },
  );

const decide = (
  target: Parameters<typeof decideRequest>[1],
  outcome: Parameters<typeof decideRequest>[2],
  reason?: string,
) =>
  prisma.$transaction((tx) =>
    decideRequest(tx, target, outcome, { now: NOW, by: 'owner', reason }),
  );

async function linkTokens(bookingId: string, attendeeId?: string) {
  for (const purpose of ['APPROVE', 'DECLINE'] as const) {
    await prisma.bookingToken.create({
      data: {
        bookingId,
        attendeeId: attendeeId ?? null,
        purpose,
        tokenHash: `${purpose}-${attendeeId ?? bookingId}`,
        expiresAt: at('09:00'),
      },
    });
  }
}

describe('decideRequest on a one-on-one request', () => {
  it('approves once: status, decider, version, spent links, history; a second try is null', async () => {
    const booking = await request();
    await linkTokens(booking.id);

    const first = await decide({ bookingId: booking.id }, 'CONFIRMED');
    const second = await decide({ bookingId: booking.id }, 'DECLINED');

    expect(first).toMatchObject({ bookingId: booking.id, hostId, version: 2, attendeeId: null });
    expect(second).toBeNull();
    expect(await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).toMatchObject({
      status: 'CONFIRMED',
      decidedBy: 'owner',
      decidedAt: NOW,
    });
    expect(await prisma.bookingToken.count({ where: { revokedAt: null } })).toBe(0);
    expect((await prisma.bookingEvent.findFirstOrThrow()).type).toBe('APPROVED');
    // An approval's side effects need fresh links: the caller writes them.
    expect(await prisma.domainEvent.count()).toBe(0);
  });

  it('declines with the owner’s note in the outbox', async () => {
    const booking = await request();

    await decide({ bookingId: booking.id }, 'DECLINED', 'Fully booked');

    const [event] = await prisma.domainEvent.findMany();
    expect(event).toMatchObject({ type: 'booking.declined', aggregateId: booking.id });
    expect(event?.payload).toEqual({
      bookingId: booking.id,
      hostId,
      version: 2,
      reason: 'DECLINED',
      message: 'Fully booked',
    });
  });

  it('lets exactly one of a racing approve and expiry win', async () => {
    const booking = await request();

    const results = await Promise.all([
      decide({ bookingId: booking.id }, 'CONFIRMED'),
      decide({ bookingId: booking.id }, 'EXPIRED'),
    ]);

    expect(results.filter((result) => result !== null)).toHaveLength(1);
    expect(await prisma.bookingEvent.count()).toBe(1);
  });

  it('frees the time: a new booking may take it after a decline', async () => {
    const booking = await request();
    await decide({ bookingId: booking.id }, 'DECLINED');

    const write = createBooking(prisma, { hostId, eventTypeId }, { startUtc: at('10:00') });

    expect(await sqlState(write)).toBeUndefined();
  });

  it('refuses a PENDING booking without an expiry', async () => {
    const write = createBooking(
      prisma,
      { hostId, eventTypeId },
      { startUtc: at('10:00'), status: 'PENDING' },
    );

    expect(await sqlState(write)).toBe(CHECK);
  });
});

describe('decideRequest on a group attendee (D1)', () => {
  async function session(status: 'PENDING' | 'CONFIRMED', seats: number) {
    return createBooking(
      prisma,
      { hostId, eventTypeId },
      {
        startUtc: at('10:00'),
        status,
        seatLimit: 5,
        seatsTaken: seats,
        approvalExpiresAt: status === 'PENDING' ? at('09:00') : null,
      },
    );
  }
  const pending = (bookingId: string) =>
    createAttendee(prisma, bookingId, { status: 'PENDING', approvalExpiresAt: at('09:00') });

  it('the first approval confirms a waiting session', async () => {
    const { id } = await session('PENDING', 2);
    const ann = await pending(id);
    await pending(id);
    await linkTokens(id, ann.id);

    const decided = await decide({ bookingId: id, attendeeId: ann.id }, 'CONFIRMED');

    expect(decided).toMatchObject({ sessionConfirmed: true, sessionClosed: false });
    expect(await prisma.booking.findUniqueOrThrow({ where: { id } })).toMatchObject({
      status: 'CONFIRMED',
      seatsTaken: 2,
    });
  });

  it('a decline gives the seat back; the last one closes a waiting session', async () => {
    const { id } = await session('PENDING', 2);
    const ann = await pending(id);
    const bob = await pending(id);

    const first = await decide({ bookingId: id, attendeeId: ann.id }, 'DECLINED');
    const last = await decide({ bookingId: id, attendeeId: bob.id }, 'EXPIRED');

    expect(first?.sessionClosed).toBe(false);
    expect(last?.sessionClosed).toBe(true);
    expect(await prisma.booking.findUniqueOrThrow({ where: { id } })).toMatchObject({
      status: 'EXPIRED',
      seatsTaken: 0,
    });
  });

  it('a decline in a confirmed session leaves it confirmed', async () => {
    const { id } = await session('CONFIRMED', 2);
    await createAttendee(prisma, id);
    const ann = await pending(id);

    await decide({ bookingId: id, attendeeId: ann.id }, 'DECLINED');

    expect(await prisma.booking.findUniqueOrThrow({ where: { id } })).toMatchObject({
      status: 'CONFIRMED',
      seatsTaken: 1,
    });
  });

  it('ignores an attendee of another session', async () => {
    const { id } = await session('PENDING', 1);
    const other = await createBooking(
      prisma,
      { hostId, eventTypeId },
      { startUtc: at('12:00'), seatLimit: 5, seatsTaken: 1 },
    );
    const stranger = await createAttendee(prisma, other.id, {
      status: 'PENDING',
      approvalExpiresAt: at('09:00'),
    });

    expect(await decide({ bookingId: id, attendeeId: stranger.id }, 'CONFIRMED')).toBeNull();
  });
});

describe('overdueRequests', () => {
  it('finds overdue requests and attendees, oldest first, and nothing else', async () => {
    const late = await request('10:00', '07:00');
    await request('11:00', '09:00');
    const { id: sessionId } = await createBooking(
      prisma,
      { hostId, eventTypeId },
      { startUtc: at('13:00'), seatLimit: 5, seatsTaken: 1 },
    );
    const attendee = await createAttendee(prisma, sessionId, {
      status: 'PENDING',
      approvalExpiresAt: at('07:30'),
    });

    expect(await overdueRequests(prisma, NOW, 10)).toEqual([
      { bookingId: late.id },
      { bookingId: sessionId, attendeeId: attendee.id },
    ]);
  });
});
