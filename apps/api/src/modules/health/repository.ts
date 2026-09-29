import type { Database } from '../../lib/db';

export interface HealthRepository {
  pingDatabase(): Promise<void>;
}

export function createHealthRepository(prisma: Database): HealthRepository {
  return {
    pingDatabase: async () => {
      await prisma.$queryRaw`SELECT 1`;
    },
  };
}
