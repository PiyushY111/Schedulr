import { PrismaPg } from '@prisma/adapter-pg';

import { PrismaClient } from './generated/prisma/client';

export interface PrismaClientOptions {
  url: string;
  /** Log SQL queries (development only). */
  logQueries?: boolean;
}

export function createPrismaClient({ url, logQueries = false }: PrismaClientOptions): PrismaClient {
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString: url }),
    log: logQueries ? ['query', 'warn', 'error'] : ['warn', 'error'],
  });
}
