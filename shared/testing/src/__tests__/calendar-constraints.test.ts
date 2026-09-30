import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';

import { truncateAll } from '../db';
import { createOwner } from '../factories';
import { createBusyBlock, createCalendar, createCalendarConnection } from '../factories/calendar';

import { CHECK, sqlState, UNIQUE } from './sql-state';

let prisma: PrismaClient;
let ownerId: string;

const at = (iso: string) => new Date(iso);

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

describe('calendars', () => {
  it('allows one destination calendar per owner, across connections', async () => {
    const first = await createCalendarConnection(prisma, ownerId);
    const second = await createCalendarConnection(prisma, ownerId);
    await createCalendar(prisma, first, { isDestination: true });

    expect(await sqlState(createCalendar(prisma, first, { isDestination: true }))).toBe(UNIQUE);
    expect(await sqlState(createCalendar(prisma, second, { isDestination: true }))).toBe(UNIQUE);
    expect(
      await sqlState(createCalendar(prisma, second, { isDestination: false })),
    ).toBeUndefined();
  });

  it('only lets a writable calendar be the destination', async () => {
    const connection = await createCalendarConnection(prisma, ownerId);

    expect(
      await sqlState(
        createCalendar(prisma, connection, { isDestination: true, accessRole: 'reader' }),
      ),
    ).toBe(CHECK);
    expect(await sqlState(createCalendar(prisma, connection, { accessRole: 'admin' }))).toBe(CHECK);
  });

  it('keeps one row per Google calendar of a connection', async () => {
    const connection = await createCalendarConnection(prisma, ownerId);
    await createCalendar(prisma, connection, { externalId: 'primary@example.test' });

    expect(
      await sqlState(createCalendar(prisma, connection, { externalId: 'primary@example.test' })),
    ).toBe(UNIQUE);
  });
});

describe('busy blocks', () => {
  it('rejects an empty or backwards range and unknown enum-like values', async () => {
    const calendar = await createCalendar(prisma, await createCalendarConnection(prisma, ownerId));
    const start = at('2026-10-05T10:00:00Z');

    expect(
      await sqlState(createBusyBlock(prisma, calendar.id, { startUtc: start, endUtc: start })),
    ).toBe(CHECK);
    expect(
      await sqlState(
        createBusyBlock(prisma, calendar.id, {
          startUtc: start,
          endUtc: at('2026-10-05T11:00:00Z'),
          transparency: 'maybe',
        }),
      ),
    ).toBe(CHECK);
    expect(
      await sqlState(
        createBusyBlock(prisma, calendar.id, {
          startUtc: start,
          endUtc: at('2026-10-05T11:00:00Z'),
          selfResponse: 'nope',
        }),
      ),
    ).toBe(CHECK);
  });

  it('has one row per event instance, so imports upsert', async () => {
    const calendar = await createCalendar(prisma, await createCalendarConnection(prisma, ownerId));
    const block = {
      startUtc: at('2026-10-05T10:00:00Z'),
      endUtc: at('2026-10-05T11:00:00Z'),
      externalEventId: 'evt_1',
    };
    await createBusyBlock(prisma, calendar.id, block);

    expect(await sqlState(createBusyBlock(prisma, calendar.id, block))).toBe(UNIQUE);
    await prisma.busyBlock.upsert({
      where: { calendarId_externalEventId: { calendarId: calendar.id, externalEventId: 'evt_1' } },
      create: { ...block, calendarId: calendar.id, transparency: 'opaque', isAllDay: false },
      update: { endUtc: at('2026-10-05T12:00:00Z') },
    });
    expect(await prisma.busyBlock.count()).toBe(1);
  });

  it('uses the GiST range index for overlap lookups', async () => {
    const calendar = await createCalendar(prisma, await createCalendarConnection(prisma, ownerId));

    const plan = await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL enable_seqscan = off');
      return tx.$queryRawUnsafe<{ 'QUERY PLAN': string }[]>(
        `EXPLAIN SELECT id FROM busy_blocks WHERE calendar_id = '${calendar.id}'::uuid
           AND tstzrange(start_utc, end_utc, '[)') && tstzrange('2026-10-05', '2026-10-06', '[)')`,
      );
    });

    expect(plan.map((row) => row['QUERY PLAN']).join('\n')).toContain('busy_blocks_calendar_range');
  });
});

describe('cascades and pairs', () => {
  it('deleting a connection removes its calendars and busy blocks', async () => {
    const connection = await createCalendarConnection(prisma, ownerId);
    const calendar = await createCalendar(prisma, connection);
    await createBusyBlock(prisma, calendar.id, {
      startUtc: at('2026-10-05T10:00:00Z'),
      endUtc: at('2026-10-05T11:00:00Z'),
    });

    await prisma.calendarConnection.delete({ where: { id: connection.id } });

    expect([await prisma.calendar.count(), await prisma.busyBlock.count()]).toEqual([0, 0]);
  });

  it('deleting the owner removes connections and calendar settings', async () => {
    await createCalendarConnection(prisma, ownerId);
    await prisma.userCalendarSettings.create({ data: { userId: ownerId } });

    await prisma.user.delete({ where: { id: ownerId } });

    expect([
      await prisma.calendarConnection.count(),
      await prisma.userCalendarSettings.count(),
    ]).toEqual([0, 0]);
  });

  it('records an error message and its time together', async () => {
    expect(
      await sqlState(createCalendarConnection(prisma, ownerId, { lastError: 'invalid_grant' })),
    ).toBe(CHECK);
  });
});
