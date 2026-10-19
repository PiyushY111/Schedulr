import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';

import { truncateAll } from '../db';
import { createCoHost, createOwner } from '../factories';
import { createBooking } from '../factories/booking';
import { createEventType } from '../factories/scheduling';

import { EXCLUSION, sqlState } from './sql-state';

/**
 * Phase 13 M1: `booking_hosts` carries "no host double-booked" (exclusion constraint per user),
 * kept in step with `bookings` by triggers. Collective events (M2) add more host rows per booking.
 */
const DB_DIR = fileURLToPath(new URL('../../../db/', import.meta.url));
const migrationSql = (suffix: string) => {
  const dir = readdirSync(`${DB_DIR}prisma/migrations`).find((name) => name.endsWith(suffix));
  if (dir === undefined) throw new Error(`No migration *${suffix}`);
  return readFileSync(`${DB_DIR}prisma/migrations/${dir}/migration.sql`, 'utf8');
};
const sqlScript = (name: string) => readFileSync(`${DB_DIR}sql/${name}`, 'utf8');

let prisma: PrismaClient;
let hostId: string;
let eventTypeId: string;

const at = (time: string, day = 5) =>
  new Date(`2026-10-${String(day).padStart(2, '0')}T${time}:00Z`);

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

/** A second host row on an existing booking, as collective events (M2) will write it. */
const addHost = (booking: { id: string; startUtc: Date; endUtc: Date }, userId: string) =>
  prisma.bookingHost.create({
    data: {
      bookingId: booking.id,
      userId,
      role: 'HOST',
      startUtc: booking.startUtc,
      endUtc: booking.endUtc,
      active: true,
    },
  });

describe('booking_hosts rows', () => {
  it('every new booking gets its ORGANIZER row in the same statement', async () => {
    const booking = await book('10:00');

    const rows = await prisma.bookingHost.findMany({ where: { bookingId: booking.id } });

    expect(rows).toEqual([
      expect.objectContaining({
        userId: hostId,
        role: 'ORGANIZER',
        startUtc: booking.startUtc,
        endUtc: booking.endUtc,
        active: true,
      }),
    ]);
  });

  it('marks PENDING active and closed statuses inactive', async () => {
    const pending = await book('10:00', {
      status: 'PENDING',
      approvalExpiresAt: at('09:00', 6),
    });
    const cancelled = await book('11:00', {
      status: 'CANCELLED',
      cancelledAt: at('09:00'),
      cancelledBy: 'owner',
    });

    const rows = await prisma.bookingHost.findMany({ orderBy: { startUtc: 'asc' } });

    expect(rows.map((row) => [row.bookingId, row.active])).toEqual([
      [pending.id, true],
      [cancelled.id, false],
    ]);
  });
});

describe('booking_host_no_overlap', () => {
  it('rejects two overlapping active rows for one user (23P01)', async () => {
    const { id: otherEvent } = await createEventType(prisma, hostId);
    const { user: coHost } = await createCoHost(prisma, hostId);
    const first = await book('10:00');
    const coHostBooking = await createBooking(
      prisma,
      { hostId: coHost.id, eventTypeId: otherEvent },
      { startUtc: at('10:15') },
    );

    // The owner joins the co-host's 10:15 meeting while already busy at 10:00–10:30.
    expect(await sqlState(addHost(coHostBooking, hostId))).toBe(EXCLUSION);
    expect(first.id).not.toBe(coHostBooking.id);
  });

  it('allows the same time for different users', async () => {
    const { user: coHost } = await createCoHost(prisma, hostId);
    const booking = await book('10:00');

    expect(
      await sqlState(
        createBooking(prisma, { hostId: coHost.id, eventTypeId }, { startUtc: at('10:00') }),
      ),
    ).toBeUndefined();
    expect(await sqlState(addHost(booking, coHost.id))).toBe(EXCLUSION);
  });

  it('still rejects a second overlapping booking of the same host', async () => {
    await book('10:00');

    expect(await sqlState(book('10:15'))).toBe(EXCLUSION);
    expect(await sqlState(book('10:30'))).toBeUndefined();
  });
});

describe('booking_host_sync trigger', () => {
  it('moves the host range with a reschedule of the booking', async () => {
    const booking = await book('10:00');

    await prisma.booking.update({
      where: { id: booking.id },
      data: { startUtc: at('14:00'), endUtc: at('14:30') },
    });

    const row = await prisma.bookingHost.findFirstOrThrow({ where: { bookingId: booking.id } });
    expect([row.startUtc, row.endUtc]).toEqual([at('14:00'), at('14:30')]);
  });

  it('fails the whole transaction when a move would overlap another booking', async () => {
    const moving = await book('10:00');
    await book('14:00');

    const state = await sqlState(
      prisma.$transaction([
        prisma.booking.update({ where: { id: moving.id }, data: { ownerNotes: 'moved' } }),
        prisma.booking.update({
          where: { id: moving.id },
          data: { startUtc: at('14:15'), endUtc: at('14:45') },
        }),
      ]),
    );

    expect(state).toBe(EXCLUSION);
    const unchanged = await prisma.booking.findUniqueOrThrow({ where: { id: moving.id } });
    expect([unchanged.startUtc, unchanged.ownerNotes]).toEqual([at('10:00'), null]);
  });

  it('frees the time on cancel: the slot is bookable again', async () => {
    const booking = await book('10:00');

    await prisma.booking.update({
      where: { id: booking.id },
      data: { status: 'CANCELLED', cancelledAt: at('09:00'), cancelledBy: 'invitee' },
    });

    const row = await prisma.bookingHost.findFirstOrThrow({ where: { bookingId: booking.id } });
    expect(row.active).toBe(false);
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

  it('follows a change of organizer (round-robin reassignment, M3)', async () => {
    const { user: coHost } = await createCoHost(prisma, hostId);
    const booking = await book('10:00');

    await prisma.booking.update({ where: { id: booking.id }, data: { hostId: coHost.id } });

    const rows = await prisma.bookingHost.findMany({ where: { bookingId: booking.id } });
    expect(rows.map((row) => [row.userId, row.role])).toEqual([[coHost.id, 'ORGANIZER']]);
  });

  it('goes with the booking when it is deleted', async () => {
    const booking = await book('10:00');

    await prisma.booking.delete({ where: { id: booking.id } });

    expect(await prisma.bookingHost.count()).toBe(0);
  });
});

describe('schema objects (Prisma cannot model them)', () => {
  it('has the exclusion constraint on booking_hosts, and none left on bookings', async () => {
    const rows = await prisma.$queryRaw<{ name: string; definition: string }[]>`
      SELECT conname AS name, pg_get_constraintdef(oid) AS definition FROM pg_constraint
      WHERE contype = 'x' AND conrelid IN ('booking_hosts'::regclass, 'bookings'::regclass)`;

    expect(rows.map((row) => row.name)).toEqual(['booking_host_no_overlap']);
    expect(rows[0]?.definition).toContain('user_id WITH =');
    expect(rows[0]?.definition).toContain("tstzrange(start_utc, end_utc, '[)'::text) WITH &&");
    expect(rows[0]?.definition).toContain('WHERE (active)');
  });

  it('has the insert and sync triggers on bookings', async () => {
    const rows = await prisma.$queryRaw<{ name: string }[]>`
      SELECT tgname AS name FROM pg_trigger
      WHERE tgrelid = 'bookings'::regclass AND NOT tgisinternal ORDER BY tgname`;

    expect(rows.map((row) => row.name)).toEqual(
      expect.arrayContaining(['booking_host_organizer', 'booking_host_sync']),
    );
  });
});

describe('backfill and parity scripts', () => {
  it('backfills 1 000 mixed bookings and passes the parity and preflight checks', async () => {
    const statuses = ['CONFIRMED', 'CANCELLED', 'RESCHEDULED', 'PENDING'] as const;
    const base = Date.UTC(2026, 10, 1);
    await prisma.booking.createMany({
      data: Array.from({ length: 1000 }, (_, index) => {
        const status = statuses[index % statuses.length] ?? 'CONFIRMED';
        const startUtc = new Date(base + index * 3_600_000);
        return {
          uid: `backfill${String(index).padStart(14, '0')}`,
          hostId,
          eventTypeId,
          status,
          startUtc,
          endUtc: new Date(startUtc.getTime() + 1_800_000),
          durationMin: 30,
          inviteeTimeZone: 'UTC',
          title: 'Meeting',
          icsUid: `backfill-${String(index)}@scheduler.test`,
          ...(status === 'PENDING' ? { approvalExpiresAt: new Date(base) } : {}),
          ...(status === 'CANCELLED' ? { cancelledAt: new Date(base), cancelledBy: 'owner' } : {}),
        };
      }),
    });
    // As if the bookings predated the table: the trigger's rows are wiped, then backfilled.
    await prisma.bookingHost.deleteMany();

    await prisma.$executeRawUnsafe(migrationSql('_booking_host_backfill'));

    expect(await prisma.bookingHost.count()).toBe(1000);
    expect(await prisma.bookingHost.count({ where: { active: true } })).toBe(500);
    expect(await prisma.$queryRawUnsafe(sqlScript('verify-booking-host-parity.sql'))).toEqual([]);
    expect(await prisma.$queryRawUnsafe(sqlScript('preflight-booking-host-overlaps.sql'))).toEqual(
      [],
    );
  });

  it('is idempotent (re-running inserts nothing)', async () => {
    await book('10:00');

    await prisma.$executeRawUnsafe(migrationSql('_booking_host_backfill'));

    expect(await prisma.bookingHost.count()).toBe(1);
  });

  it('parity reports a booking without its organizer row', async () => {
    const booking = await book('10:00');
    await prisma.bookingHost.deleteMany();

    const problems = await prisma.$queryRawUnsafe<{ booking_id: string; problem: string }[]>(
      sqlScript('verify-booking-host-parity.sql'),
    );

    expect(problems).toEqual([{ booking_id: booking.id, problem: 'organizer_count' }]);
  });
});
