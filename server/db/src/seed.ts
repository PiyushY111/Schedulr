import { baseEnvSchema, loadEnv } from '@scheduler/shared/env';

import { createPrismaClient } from './client';
import { ensureDefaultSchedule } from './default-schedule';
import { ensureNotificationPreference } from './notification-preference';

const { DATABASE_URL } = loadEnv(baseEnvSchema.pick({ DATABASE_URL: true }));

/**
 * Idempotent: safe to run on every `pnpm bootstrap`. Backfills the owner's default schedule and
 * (Phase 10) default notification preferences.
 */
async function seed(): Promise<void> {
  const prisma = createPrismaClient({ url: DATABASE_URL });
  try {
    const owner = await prisma.user.findFirst({ where: { role: 'OWNER' } });
    if (owner === null) {
      process.stdout.write('Seed: no owner yet, nothing to seed.\n');
      return;
    }
    const created = await ensureDefaultSchedule(prisma, owner.id, owner.timeZone);
    process.stdout.write(
      created ? 'Seed: created the default schedule.\n' : 'Seed: owner already has schedules.\n',
    );
    await ensureNotificationPreference(prisma, owner.id);
    process.stdout.write('Seed: notification preferences present.\n');
  } finally {
    await prisma.$disconnect();
  }
}

await seed();
