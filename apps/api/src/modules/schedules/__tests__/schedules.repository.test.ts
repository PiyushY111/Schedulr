import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import { createOwner, createSchedule, truncateAll } from '@scheduler/testing';

import { ValidationError } from '../../../lib/errors';
import { createScheduleRepository } from '../schedules.repository';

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

describe('ScheduleRepository.replaceRules', () => {
  it('maps an overlap the database catches (Zod bypassed) to a 400 and rolls back', async () => {
    const schedule = await createSchedule(prisma, ownerId, {
      rules: [{ weekday: 2, startMinute: 60, endMinute: 120 }],
    });
    const repository = createScheduleRepository(prisma);

    const replacing = repository.replaceRules(ownerId, schedule.id, [
      { weekday: 1, startMinute: 540, endMinute: 600 },
      { weekday: 1, startMinute: 570, endMinute: 630 },
    ]);

    await expect(replacing).rejects.toBeInstanceOf(ValidationError);
    await expect(replacing).rejects.toMatchObject({ details: { overlap: true } });
    const rules = await prisma.availabilityRule.findMany({ where: { scheduleId: schedule.id } });
    expect(rules).toMatchObject([{ weekday: 2, startMinute: 60, endMinute: 120 }]);
  });

  it('treats a schedule of another owner as missing', async () => {
    // One owner per install today: a co-host (Phase 13) is just a different owner id.
    const stranger = '00000000-0000-4000-8000-000000000000';
    const theirs = await createSchedule(prisma, ownerId, { isDefault: true });
    const repository = createScheduleRepository(prisma);

    expect(await repository.findById(stranger, theirs.id)).toBeNull();
    expect(await repository.update(stranger, theirs.id, { name: 'Mine now' })).toBeNull();
    expect(await repository.replaceRules(stranger, theirs.id, [])).toBeNull();
    expect(await repository.setDefault(stranger, theirs.id)).toBeNull();
    expect(await repository.delete(stranger, theirs.id)).toBe('not-found');
    expect(await repository.list(stranger)).toEqual([]);
    expect(await prisma.schedule.findUniqueOrThrow({ where: { id: theirs.id } })).toMatchObject({
      name: 'Working hours',
      isDefault: true,
    });
  });
});
