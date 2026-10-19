import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';

import { Redis } from 'ioredis';

import { createPrismaClient } from '@scheduler/db';
import { truncateAll } from '@scheduler/testing';

import { E2E, EMBED_BUILD_DIR, SEED_FILE, WEB_URL } from './env.ts';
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

/** Phase 12: the embed script, pointed at this stack's web app (it checks every `url` against it). */
function buildEmbed(): void {
  execFileSync(
    'pnpm',
    ['--filter', '@scheduler/embed', 'exec', 'vite', 'build', '--outDir', EMBED_BUILD_DIR.pathname],
    {
      cwd: REPO_ROOT,
      env: { ...process.env, EMBED_APP_ORIGIN: WEB_URL, EMBED_FRAME_ORIGIN: WEB_URL },
      stdio: 'inherit',
    },
  );
}

/** A clean, migrated database, an empty Redis index, one seeded owner, and the embed script. */
export default async function globalSetup(): Promise<void> {
  buildEmbed();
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
