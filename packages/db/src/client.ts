import { PrismaPg } from '@prisma/adapter-pg';

import { PrismaClient } from './generated/prisma/client';

export interface PrismaClientOptions {
  url: string;
  /** Log SQL queries (development only). */
  logQueries?: boolean;
  /** Connection pool size (node-postgres default: 10). */
  maxConnections?: number;
}

export function createPrismaClient({
  url,
  logQueries = false,
  maxConnections,
}: PrismaClientOptions): PrismaClient {
  return new PrismaClient({
    adapter: new PrismaPg({
      connectionString: url,
      ...(maxConnections === undefined ? {} : { max: maxConnections }),
    }),
    log: logQueries ? ['query', 'warn', 'error'] : ['warn', 'error'],
  });
}
