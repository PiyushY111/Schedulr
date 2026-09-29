import type { PrismaClient } from '@scheduler/db';

const quoteIdentifier = (name: string) => `"${name.replaceAll('"', '""')}"`;

/** Empties every application table (keeps migration history). Call in `beforeEach` for isolation. */
export async function truncateAll(prisma: PrismaClient): Promise<void> {
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  if (tables.length === 0) return;

  const list = tables.map(({ tablename }) => `public.${quoteIdentifier(tablename)}`).join(', ');
  // Identifiers come from the catalog and are quoted; values are never interpolated.
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
}
