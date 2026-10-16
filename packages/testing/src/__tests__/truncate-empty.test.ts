import { describe, expect, it, vi } from 'vitest';

import type { PrismaClient } from '@scheduler/db';

import { truncateAll } from '../db';

describe('truncateAll on a schema without tables', () => {
  it('issues no TRUNCATE (an empty table list is invalid SQL)', async () => {
    const executeRawUnsafe = vi.fn();
    const prisma = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      $executeRawUnsafe: executeRawUnsafe,
    };

    await truncateAll(prisma as unknown as PrismaClient);

    expect(executeRawUnsafe).not.toHaveBeenCalled();
  });
});
