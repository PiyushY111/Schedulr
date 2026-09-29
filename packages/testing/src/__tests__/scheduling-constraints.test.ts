import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient, Prisma } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';

import { truncateAll } from '../db';
import { createOwner } from '../factories';
import { createEventType, createSchedule } from '../factories/scheduling';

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

const UNIQUE = '23505';
const CHECK = '23514';
const EXCLUSION = '23P01';

/** The Postgres SQLSTATE behind a failed write (undefined if it succeeded). */
async function sqlState(write: Promise<unknown>): Promise<string | undefined> {
  try {
    await write;
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError ||
      error instanceof Prisma.PrismaClientUnknownRequestError
    ) {
      const meta = (
        error as { meta?: { driverAdapterError?: { cause?: { originalCode?: string } } } }
      ).meta;
      return meta?.driverAdapterError?.cause?.originalCode ?? 'unknown';
    }
    throw error;
  }
  return undefined;
}

describe('event types', () => {
  it('rejects the same slug twice for one owner, case-insensitively', async () => {
    await createEventType(prisma, ownerId, { slug: 'intro' });

    expect(await sqlState(createEventType(prisma, ownerId, { slug: 'intro' }))).toBe(UNIQUE);
    expect(await sqlState(createEventType(prisma, ownerId, { slug: 'INTRO' }))).toBe(CHECK);
  });

  it('frees the slug once the event type is soft-deleted', async () => {
    const first = await createEventType(prisma, ownerId, { slug: 'intro' });
    await prisma.eventType.update({ where: { id: first.id }, data: { deletedAt: new Date() } });

    expect(await sqlState(createEventType(prisma, ownerId, { slug: 'intro' }))).toBeUndefined();
  });

  it('treats slugs case-insensitively for uniqueness (citext)', async () => {
    await createEventType(prisma, ownerId, { slug: 'intro' });

    // Bypass the lowercase format check to prove the index itself is case-insensitive.
    await prisma.$executeRawUnsafe(
      'ALTER TABLE event_types DROP CONSTRAINT event_types_slug_format',
    );
    try {
      expect(await sqlState(createEventType(prisma, ownerId, { slug: 'Intro' }))).toBe(UNIQUE);
    } finally {
      await truncateAll(prisma);
      await prisma.$executeRawUnsafe(
        `ALTER TABLE event_types ADD CONSTRAINT event_types_slug_format CHECK (slug::text ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(slug) <= 60)`,
      );
    }
  });

  it.each([
    ['a default duration not in durations', { durations: [15, 30], defaultDuration: 45 }],
    ['no durations', { durations: [], defaultDuration: 30 }],
    ['seven durations', { durations: [5, 10, 15, 20, 25, 30, 35], defaultDuration: 5 }],
    ['a duration under 5 minutes', { durations: [3], defaultDuration: 3 }],
    ['a duration over 12 hours', { durations: [725], defaultDuration: 725 }],
    ['a bad colour', { color: 'blue!!!' }],
    ['a bad slug', { slug: 'no spaces' }],
  ])('rejects %s', async (_label, overrides) => {
    expect(await sqlState(createEventType(prisma, ownerId, overrides))).toBe(CHECK);
  });
});

describe('event type settings', () => {
  const settingsCases: [string, Prisma.EventTypeSettingsUncheckedUpdateInput][] = [
    ['a negative buffer', { bufferBeforeMin: -5 }],
    ['a buffer over 4 hours', { bufferAfterMin: 245 }],
    ['notice over 90 days', { minNoticeMin: 129_601 }],
    ['a rolling window of 0 days', { windowType: 'ROLLING', windowRollingDays: 0 }],
    [
      'a rolling window with dates',
      { windowType: 'ROLLING', windowStartDate: new Date('2026-10-01') },
    ],
    [
      'a range ending before it starts',
      {
        windowType: 'RANGE',
        windowRollingDays: null,
        windowStartDate: new Date('2026-10-10'),
        windowEndDate: new Date('2026-10-01'),
      },
    ],
    ['an indefinite window with days', { windowType: 'INDEFINITE', windowRollingDays: 30 }],
    ['a daily limit of 0', { dailyLimit: 0 }],
    ['a weekly limit below the daily limit', { dailyLimit: 5, weeklyLimit: 3 }],
    ['guests allowed with max 0', { allowGuests: true, maxGuests: 0 }],
    ['guests disallowed with a max', { allowGuests: false, maxGuests: 3 }],
    ['an http redirect', { redirectUrl: 'http://example.com' }],
    ['a fixed zone mode without a zone', { timeZoneMode: 'FIXED', fixedTimeZone: null }],
    ['an invitee zone mode with a zone', { timeZoneMode: 'INVITEE', fixedTimeZone: 'UTC' }],
  ];

  it.each(settingsCases)('rejects %s', async (_label, patch) => {
    const eventType = await createEventType(prisma, ownerId);

    expect(
      await sqlState(
        prisma.eventTypeSettings.update({ where: { eventTypeId: eventType.id }, data: patch }),
      ),
    ).toBe(CHECK);
  });

  it('accepts a valid range window and fixed time zone', async () => {
    const eventType = await createEventType(prisma, ownerId);

    const write = prisma.eventTypeSettings.update({
      where: { eventTypeId: eventType.id },
      data: {
        windowType: 'RANGE',
        windowRollingDays: null,
        windowStartDate: new Date('2026-10-01'),
        windowEndDate: new Date('2026-10-31'),
        timeZoneMode: 'FIXED',
        fixedTimeZone: 'Asia/Kolkata',
      },
    });

    expect(await sqlState(write)).toBeUndefined();
  });
});

describe('schedules and rules', () => {
  it('allows at most one default schedule per owner', async () => {
    await createSchedule(prisma, ownerId, { isDefault: true });

    expect(await sqlState(createSchedule(prisma, ownerId, { isDefault: true }))).toBe(UNIQUE);
    expect(await sqlState(createSchedule(prisma, ownerId, { isDefault: false }))).toBeUndefined();
  });

  it('rejects overlapping ranges on the same weekday (exclusion constraint)', async () => {
    const write = createSchedule(prisma, ownerId, {
      rules: [
        { weekday: 1, startMinute: 540, endMinute: 720 },
        { weekday: 1, startMinute: 660, endMinute: 780 },
      ],
    });

    expect(await sqlState(write)).toBe(EXCLUSION);
  });

  it('allows adjacent ranges, and the same range on different weekdays', async () => {
    const schedule = await createSchedule(prisma, ownerId, {
      rules: [
        { weekday: 1, startMinute: 540, endMinute: 720 },
        { weekday: 1, startMinute: 720, endMinute: 1020 },
        { weekday: 2, startMinute: 540, endMinute: 720 },
      ],
    });

    expect(await prisma.availabilityRule.count({ where: { scheduleId: schedule.id } })).toBe(3);
  });

  it.each([
    ['weekday 0', { weekday: 0, startMinute: 0, endMinute: 60 }],
    ['weekday 8', { weekday: 8, startMinute: 0, endMinute: 60 }],
    ['an end past 24:00', { weekday: 1, startMinute: 0, endMinute: 1441 }],
    ['a start after the end', { weekday: 1, startMinute: 600, endMinute: 540 }],
    ['an empty range', { weekday: 1, startMinute: 540, endMinute: 540 }],
  ])('rejects a rule with %s', async (_label, rule) => {
    expect(await sqlState(createSchedule(prisma, ownerId, { rules: [rule] }))).toBe(CHECK);
  });

  it('accepts a full day ending at 24:00', async () => {
    const write = createSchedule(prisma, ownerId, {
      rules: [{ weekday: 7, startMinute: 0, endMinute: 1440 }],
    });

    expect(await sqlState(write)).toBeUndefined();
  });
});

describe('date overrides', () => {
  const override = (scheduleId: string, data: Partial<Prisma.DateOverrideUncheckedCreateInput>) =>
    prisma.dateOverride.create({
      data: { scheduleId, date: new Date('2026-12-25'), unavailable: true, ranges: [], ...data },
    });

  it.each([
    [
      'unavailable with ranges',
      { unavailable: true, ranges: [{ startMinute: 540, endMinute: 600 }] },
    ],
    ['available without ranges', { unavailable: false, ranges: [] }],
    [
      'more than 10 ranges',
      {
        unavailable: false,
        ranges: Array.from({ length: 11 }, (_, i) => ({
          startMinute: i * 60,
          endMinute: i * 60 + 30,
        })),
      },
    ],
  ])('rejects an override %s', async (_label, data) => {
    const schedule = await createSchedule(prisma, ownerId);

    expect(await sqlState(override(schedule.id, data))).toBe(CHECK);
  });

  it('allows one override per schedule and date', async () => {
    const schedule = await createSchedule(prisma, ownerId);
    await override(schedule.id, {});

    expect(await sqlState(override(schedule.id, {}))).toBe(UNIQUE);
  });
});

describe('factories', () => {
  it('create an event type with its settings row, positioned after the others', async () => {
    const first = await createEventType(prisma, ownerId);
    const second = await createEventType(prisma, ownerId);

    const settings = await prisma.eventTypeSettings.findUnique({
      where: { eventTypeId: second.id },
    });
    expect(settings?.minNoticeMin).toBe(240);
    expect(second.position).toBeGreaterThan(first.position);
    expect(first.slug).not.toBe(second.slug);
  });

  it('create a schedule with its rules', async () => {
    const schedule = await createSchedule(prisma, ownerId, {
      name: 'Working hours',
      rules: [{ weekday: 1, startMinute: 540, endMinute: 1020 }],
    });

    expect(schedule).toMatchObject({ name: 'Working hours', timeZone: 'UTC' });
    expect(await prisma.availabilityRule.count()).toBe(1);
  });
});

describe('hardening (database review)', () => {
  it.each([
    ['a rolling window with no days', `UPDATE event_type_settings SET window_rolling_days = NULL`],
    [
      'a range window with no end',
      `UPDATE event_type_settings SET window_type = 'RANGE', window_rolling_days = NULL, window_start_date = '2026-10-01', window_end_date = NULL`,
    ],
    ['a slot step of 0', `UPDATE event_type_settings SET slot_step_min = 0`],
    ['a negative cancel notice', `UPDATE event_type_settings SET cancel_min_notice_min = -1`],
    [
      'a negative reschedule notice',
      `UPDATE event_type_settings SET reschedule_min_notice_min = -1`,
    ],
    ['negative max reschedules', `UPDATE event_type_settings SET max_reschedules = -1`],
    [
      'an over-long fixed zone',
      `UPDATE event_type_settings SET time_zone_mode = 'FIXED', fixed_time_zone = repeat('x', 65)`,
    ],
    ['NULL durations', `UPDATE event_types SET durations = NULL`],
    [
      'a NULL inside durations',
      `UPDATE event_types SET durations = ARRAY[NULL, 30]::int[], default_duration = 30`,
    ],
    ['a blank title', `UPDATE event_types SET title = '   '`],
    ['non-array locations', `UPDATE event_types SET locations = '{}'::jsonb`],
  ])('rejects %s', async (_label, sql) => {
    await createEventType(prisma, ownerId);

    expect(await sqlState(prisma.$executeRawUnsafe(sql))).toBe(CHECK);
  });

  it.each([
    ['a blank schedule name', `UPDATE schedules SET name = ''`],
    ['an over-long schedule zone', `UPDATE schedules SET time_zone = repeat('x', 65)`],
  ])('rejects %s', async (_label, sql) => {
    await createSchedule(prisma, ownerId);

    expect(await sqlState(prisma.$executeRawUnsafe(sql))).toBe(CHECK);
  });

  it.each([
    ['a string element', ['09:00-10:00']],
    ['a missing key', [{ startMinute: 540 }]],
    ['an end before the start', [{ startMinute: 600, endMinute: 540 }]],
    ['an end past 24:00', [{ startMinute: 600, endMinute: 1441 }]],
    ['a fractional minute', [{ startMinute: 540.5, endMinute: 600 }]],
    [
      'overlapping elements',
      [
        { startMinute: 540, endMinute: 720 },
        { startMinute: 600, endMinute: 780 },
      ],
    ],
  ])('rejects override ranges with %s', async (_label, ranges) => {
    const schedule = await createSchedule(prisma, ownerId);

    const write = prisma.dateOverride.create({
      data: { scheduleId: schedule.id, date: new Date('2026-12-25'), unavailable: false, ranges },
    });

    expect(await sqlState(write)).toBe(CHECK);
  });

  it('accepts valid override ranges, touching ranges included', async () => {
    const schedule = await createSchedule(prisma, ownerId);

    const write = prisma.dateOverride.create({
      data: {
        scheduleId: schedule.id,
        date: new Date('2026-12-24'),
        unavailable: false,
        ranges: [
          { startMinute: 540, endMinute: 720 },
          { startMinute: 720, endMinute: 1440 },
        ],
      },
    });

    expect(await sqlState(write)).toBeUndefined();
  });

  it('checks rule overlaps per statement, so shifting a whole day at once works', async () => {
    const schedule = await createSchedule(prisma, ownerId, {
      rules: [
        { weekday: 1, startMinute: 540, endMinute: 600 },
        { weekday: 1, startMinute: 600, endMinute: 660 },
      ],
    });

    // Row by row this briefly overlaps (600–660 twice); the final state is valid.
    const shift = prisma.$executeRawUnsafe(
      `UPDATE availability_rules SET start_minute = start_minute + 60, end_minute = end_minute + 60 WHERE schedule_id = '${schedule.id}'`,
    );

    expect(await sqlState(shift)).toBeUndefined();
  });
});
