import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient, ensureDefaultSchedule } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';

import { truncateAll } from '../db';
import { createOwner } from '../factories';
import { createSchedule } from '../factories/scheduling';

let prisma: PrismaClient;
let ownerId: string;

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

describe('ensureDefaultSchedule', () => {
  it('creates "Working hours", Mon–Fri 09:00–17:00, in the given zone, as the default', async () => {
    const created = await ensureDefaultSchedule(prisma, ownerId, 'Asia/Kolkata');

    const schedule = await prisma.schedule.findFirstOrThrow({
      include: { rules: { orderBy: { weekday: 'asc' } } },
    });
    expect(created).toBe(true);
    expect(schedule).toMatchObject({
      name: 'Working hours',
      timeZone: 'Asia/Kolkata',
      isDefault: true,
    });
    expect(
      schedule.rules.map(({ weekday, startMinute, endMinute }) => [
        weekday,
        startMinute,
        endMinute,
      ]),
    ).toEqual([
      [1, 540, 1020],
      [2, 540, 1020],
      [3, 540, 1020],
      [4, 540, 1020],
      [5, 540, 1020],
    ]);
  });

  it('is idempotent, also when called concurrently', async () => {
    const results = await Promise.all(
      Array.from({ length: 5 }, () => ensureDefaultSchedule(prisma, ownerId, 'UTC')),
    );
    await ensureDefaultSchedule(prisma, ownerId, 'UTC');

    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await prisma.schedule.count()).toBe(1);
  });

  it('leaves an owner who already has schedules alone', async () => {
    await createSchedule(prisma, ownerId, { name: 'Mine', isDefault: true });

    expect(await ensureDefaultSchedule(prisma, ownerId, 'UTC')).toBe(false);
    expect(await prisma.schedule.count()).toBe(1);
  });
});
