import { Prisma } from './generated/prisma/client';
import type { PrismaClient } from './generated/prisma/client';

const WORKING_HOURS = { name: 'Working hours', startMinute: 540, endMinute: 1020 } as const;
const WEEKDAYS = [1, 2, 3, 4, 5] as const;

/**
 * Gives an owner without schedules "Working hours" (Mon–Fri 09:00–17:00, wall clock in `timeZone`)
 * as their default. Idempotent, also under concurrency: the one-default-per-owner index decides.
 * @returns whether a schedule was created
 */
export async function ensureDefaultSchedule(
  prisma: PrismaClient,
  ownerId: string,
  timeZone: string,
): Promise<boolean> {
  if ((await prisma.schedule.count({ where: { ownerId } })) > 0) return false;
  const { name, startMinute, endMinute } = WORKING_HOURS;
  try {
    await prisma.schedule.create({
      data: {
        ownerId,
        name,
        timeZone,
        isDefault: true,
        rules: { create: WEEKDAYS.map((weekday) => ({ weekday, startMinute, endMinute })) },
      },
    });
    return true;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return false;
    }
    throw error;
  }
}
