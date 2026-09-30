import { Prisma } from '@scheduler/db';

export const UNIQUE = '23505';
export const CHECK = '23514';
export const EXCLUSION = '23P01';

/** The Postgres SQLSTATE behind a failed write (undefined if it succeeded). */
export async function sqlState(write: Promise<unknown>): Promise<string | undefined> {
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
