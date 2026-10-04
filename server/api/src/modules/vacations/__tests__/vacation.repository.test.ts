import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import { createOwner, truncateAll } from '@scheduler/testing';

import { ConflictError, ValidationError } from '../../../lib/errors';
import { createVacationRepository } from '../vacation.repository';

/** Phase 9 M0 against real Postgres: the overlap exclusion and the date check. */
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

const period = (startDate: string, endDate: string) => ({ startDate, endDate, message: null });

describe('VacationRepository', () => {
  it('stores and lists periods as owner-local dates', async () => {
    const vacations = createVacationRepository(prisma);

    await vacations.create(ownerId, { ...period('2026-12-24', '2026-12-31'), message: 'Holidays' });

    expect(await vacations.list(ownerId)).toEqual([
      {
        id: expect.any(String),
        startDate: '2026-12-24',
        endDate: '2026-12-31',
        message: 'Holidays',
      },
    ]);
  });

  it('refuses an overlapping period with 409 CONFLICT', async () => {
    const vacations = createVacationRepository(prisma);
    await vacations.create(ownerId, period('2026-12-24', '2026-12-31'));

    await expect(
      vacations.create(ownerId, period('2026-12-31', '2027-01-02')),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it('allows back-to-back periods (inclusive dates, no shared day)', async () => {
    const vacations = createVacationRepository(prisma);
    await vacations.create(ownerId, period('2026-12-24', '2026-12-31'));

    await vacations.create(ownerId, period('2027-01-01', '2027-01-03'));

    expect(await vacations.list(ownerId)).toHaveLength(2);
  });

  it('rejects an end before the start (database check)', async () => {
    const vacations = createVacationRepository(prisma);

    await expect(
      vacations.create(ownerId, period('2026-12-31', '2026-12-24')),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('finds the periods touching a date range', async () => {
    const vacations = createVacationRepository(prisma);
    await vacations.create(ownerId, period('2026-10-01', '2026-10-03'));
    await vacations.create(ownerId, period('2026-11-01', '2026-11-05'));

    const found = await vacations.overlapping(ownerId, '2026-10-03', '2026-10-31');

    expect(found.map((v) => v.startDate)).toEqual(['2026-10-01']);
  });

  it('removes only the owner’s periods', async () => {
    const vacations = createVacationRepository(prisma);
    const created = await vacations.create(ownerId, period('2026-10-01', '2026-10-03'));

    expect(await vacations.remove(randomUUID(), created.id)).toBe(false);
    expect(await vacations.remove(ownerId, created.id)).toBe(true);
  });
});
