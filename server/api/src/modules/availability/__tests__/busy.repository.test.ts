import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import { fromIsoUtc } from '@scheduler/scheduling';
import {
  createBusyBlock,
  createCalendar,
  createCalendarConnection,
  createOwner,
  truncateAll,
} from '@scheduler/testing';

import { blocksInQuery, createBusyRepository } from '../busy.repository';

let prisma: PrismaClient;
let calendarId: string;

const at = (iso: string) => new Date(iso);
const RANGE = {
  start: fromIsoUtc('2026-10-05T00:00:00Z'),
  end: fromIsoUtc('2026-10-06T00:00:00Z'),
};

beforeAll(() => {
  prisma = createPrismaClient({ url: inject('databaseUrl') });
});

afterAll(async () => {
  await prisma.$disconnect();
});

beforeEach(async () => {
  await truncateAll(prisma);
  const { user } = await createOwner(prisma);
  calendarId = (await createCalendar(prisma, await createCalendarConnection(prisma, user.id))).id;
});

describe('busy repository', () => {
  it('returns the blocks overlapping the range, touching edges excluded', async () => {
    const block = (id: string, start: string, end: string) =>
      createBusyBlock(prisma, calendarId, {
        externalEventId: id,
        startUtc: at(start),
        endUtc: at(end),
      });
    await block('before', '2026-10-04T22:00:00Z', '2026-10-05T00:00:00Z');
    await block('inside', '2026-10-05T10:00:00Z', '2026-10-05T11:00:00Z');
    await block('spanning', '2026-10-04T00:00:00Z', '2026-10-07T00:00:00Z');
    await block('after', '2026-10-06T00:00:00Z', '2026-10-06T01:00:00Z');

    const rows = await createBusyRepository(prisma).blocksIn([calendarId], RANGE);

    expect(rows.map((row) => row.startUtc.toISOString()).sort()).toEqual([
      '2026-10-04T00:00:00.000Z',
      '2026-10-05T10:00:00.000Z',
    ]);
    expect(rows[0]).toMatchObject({ calendarId, transparency: 'opaque', bookingId: null });
  });

  it('is served by the GiST range index (the query the app runs)', async () => {
    const plan = await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL enable_seqscan = off');
      return tx.$queryRaw<
        { 'QUERY PLAN': string }[]
      >`EXPLAIN ${blocksInQuery([calendarId], RANGE)}`;
    });

    expect(plan.map((row) => row['QUERY PLAN']).join('\n')).toContain('busy_blocks_calendar_range');
  });
});
