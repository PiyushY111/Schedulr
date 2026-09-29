import { baseEnvSchema, loadEnv } from '@scheduler/shared/env';

import { createPrismaClient } from './client';

const { DATABASE_URL } = loadEnv(baseEnvSchema.pick({ DATABASE_URL: true }));

/** Idempotent: safe to run on every `pnpm bootstrap`. Phase 3 adds the default schedule here. */
async function seed(): Promise<void> {
  const prisma = createPrismaClient({ url: DATABASE_URL });
  try {
    await prisma.$queryRaw`SELECT 1`;
    process.stdout.write('Seed: nothing to seed yet.\n');
  } finally {
    await prisma.$disconnect();
  }
}

await seed();
