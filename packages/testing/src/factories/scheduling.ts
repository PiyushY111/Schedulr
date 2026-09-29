import { randomBytes } from 'node:crypto';

import type { EventType, Prisma, PrismaClient, Schedule } from '@scheduler/db';

export type EventTypeFixture = Partial<
  Omit<Prisma.EventTypeUncheckedCreateInput, 'ownerId' | 'settings'>
> & {
  settings?: Partial<Omit<Prisma.EventTypeSettingsUncheckedCreateInput, 'eventTypeId'>>;
};

/**
 * An event type (with its settings row, as the API always creates both) placed after the owner's
 * existing ones. Slug and title are unique per call.
 */
export async function createEventType(
  prisma: PrismaClient,
  ownerId: string,
  { settings = {}, ...overrides }: EventTypeFixture = {},
): Promise<EventType> {
  const suffix = randomBytes(3).toString('hex');
  const last = await prisma.eventType.aggregate({ where: { ownerId }, _max: { position: true } });
  return prisma.eventType.create({
    data: {
      ownerId,
      slug: `meeting-${suffix}`,
      title: `Meeting ${suffix}`,
      durations: [30],
      defaultDuration: 30,
      position: (last._max.position ?? -1) + 1,
      ...overrides,
      settings: { create: settings },
    },
  });
}

export interface RuleFixture {
  weekday: number;
  startMinute: number;
  endMinute: number;
}

export type ScheduleFixture = Partial<
  Omit<Prisma.ScheduleUncheckedCreateInput, 'ownerId' | 'rules'>
> & {
  rules?: RuleFixture[];
};

/** A schedule (UTC by default) with the given weekly rules. */
export function createSchedule(
  prisma: PrismaClient,
  ownerId: string,
  { rules = [], ...overrides }: ScheduleFixture = {},
): Promise<Schedule> {
  return prisma.schedule.create({
    data: {
      ownerId,
      name: 'Working hours',
      timeZone: 'UTC',
      ...overrides,
      rules: { create: rules },
    },
  });
}
