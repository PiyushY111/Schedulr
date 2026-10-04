import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import { createOwner, truncateAll } from '@scheduler/testing';

import { ConflictError } from '../../../lib/errors';
import { createGlobalRuleRepository } from '../global-rule.repository';

/** Phase 9 M0 against real Postgres: the partial unique index and owner scoping. */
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

const maxPerDay = { type: 'MAX_MEETINGS_PER_DAY' as const, config: { max: 4 } };
const focus = (start: number) => ({
  type: 'FOCUS_BLOCK' as const,
  config: { weekdays: [1, 2, 3, 4, 5], startMinute: start, endMinute: start + 120 },
});

describe('GlobalRuleRepository', () => {
  it('creates and lists rules in position order', async () => {
    const rules = createGlobalRuleRepository(prisma);
    await rules.create(ownerId, { ...maxPerDay, position: 1 });
    await rules.create(ownerId, { type: 'MIN_GAP', config: { minutes: 15 }, position: 0 });

    expect((await rules.list(ownerId)).map((rule) => rule.type)).toEqual([
      'MIN_GAP',
      'MAX_MEETINGS_PER_DAY',
    ]);
  });

  it('refuses a second rule of the same type with 409 CONFLICT', async () => {
    const rules = createGlobalRuleRepository(prisma);
    await rules.create(ownerId, maxPerDay);

    await expect(rules.create(ownerId, maxPerDay)).rejects.toBeInstanceOf(ConflictError);
  });

  it('allows several focus blocks', async () => {
    const rules = createGlobalRuleRepository(prisma);
    await rules.create(ownerId, focus(540));
    await rules.create(ownerId, focus(840));

    expect(await rules.list(ownerId)).toHaveLength(2);
  });

  it('lists only active rules for the engine', async () => {
    const rules = createGlobalRuleRepository(prisma);
    await rules.create(ownerId, maxPerDay);
    await rules.create(ownerId, { ...focus(540), active: false });

    expect((await rules.listActive(ownerId)).map((rule) => rule.type)).toEqual([
      'MAX_MEETINGS_PER_DAY',
    ]);
  });

  it('updates and removes only the owner’s rules', async () => {
    const rules = createGlobalRuleRepository(prisma);
    const rule = await rules.create(ownerId, maxPerDay);
    const stranger = randomUUID();

    expect(await rules.update(stranger, rule.id, { active: false })).toBeNull();
    expect(await rules.remove(stranger, rule.id)).toBe(false);
    expect(await rules.update(ownerId, rule.id, { config: { max: 6 } })).toMatchObject({
      config: { max: 6 },
    });
    expect(await rules.remove(ownerId, rule.id)).toBe(true);
  });

  it('rejects a config that is not an object (database check)', async () => {
    await expect(
      prisma.$executeRaw`INSERT INTO global_rules (id, owner_id, type, config, updated_at)
        VALUES (gen_random_uuid(), ${ownerId}::uuid, 'MIN_GAP', '[1]'::jsonb, now())`,
    ).rejects.toThrow(/global_rules_config_object/);
  });
});
