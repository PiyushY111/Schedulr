import { DEFAULT_NOTIFICATION_CHANNELS } from '@scheduler/shared';

import type { PrismaClient } from './generated/prisma/client';

/**
 * Phase 10: gives the owner the default notification preferences (every channel on, agenda at
 * 07:30, weekly summary Monday 08:00). Idempotent: an existing row is never changed.
 */
export async function ensureNotificationPreference(
  prisma: PrismaClient,
  userId: string,
): Promise<void> {
  await prisma.notificationPreference.upsert({
    where: { userId },
    create: { userId, channels: DEFAULT_NOTIFICATION_CHANNELS },
    update: {},
  });
}
