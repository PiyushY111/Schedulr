import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';

import { Redis } from 'ioredis';

import { createPrismaClient } from '@scheduler/db';
import { truncateAll } from '@scheduler/testing';

import { E2E, SEED_FILE } from './env.ts';
import { seedOwner } from './fixtures/seed-owner.ts';

const REPO_ROOT = new URL('..', import.meta.url).pathname;

/** `scheduler_e2e` next to the dev database, created on first use. */
async function ensureDatabase(): Promise<void> {
  const url = new URL(E2E.databaseUrl);
  const name = url.pathname.slice(1);
  url.pathname = '/postgres';
  const admin = createPrismaClient({ url: url.toString() });
  try {
    const rows = await admin.$queryRaw<
      unknown[]
    >`SELECT 1 FROM pg_database WHERE datname = ${name}`;
    if (rows.length === 0)
      await admin.$executeRawUnsafe(`CREATE DATABASE "${name.replaceAll('"', '')}"`);
  } finally {
    await admin.$disconnect();
  }
}

/** A clean, migrated database, an empty Redis index, and one seeded owner. */
export default async function globalSetup(): Promise<void> {
  await ensureDatabase();
  execFileSync('pnpm', ['--filter', '@scheduler/db', 'db:migrate:deploy'], {
    cwd: REPO_ROOT,
    env: { ...process.env, DATABASE_URL: E2E.databaseUrl },
    stdio: 'inherit',
  });

  const redis = new Redis(E2E.redisUrl);
  await redis.flushdb();
  await redis.quit();

  const prisma = createPrismaClient({ url: E2E.databaseUrl });
  try {
    await truncateAll(prisma);
    const seed = await seedOwner(prisma);
    mkdirSync(new URL('.', SEED_FILE), { recursive: true });
    writeFileSync(SEED_FILE, JSON.stringify(seed, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}
