import { describe, expect, it, vi } from 'vitest';

import { createHoldJobs } from '../holds';
import type { HoldJobsRepository } from '../holds';

const DAY_MS = 86_400_000;
const NOW = Date.UTC(2026, 9, 14, 4, 30);
const OWNER = '6f1c0d1e-4b8a-4c51-9f0e-3f3c2a1b0c9d';
const HOLD = '0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90';

function setup(purged = 0) {
  const repository: HoldJobsRepository = {
    purgeEndedBefore: vi.fn(() => Promise.resolve(purged)),
  };
  const invalidate = vi.fn(() => Promise.resolve(7));
  const logger = { info: vi.fn() };
  const jobs = createHoldJobs({ repository, invalidate, clock: { now: () => NOW }, logger });
  return { jobs, repository, invalidate, logger };
}

describe('durable hold jobs (Phase 11 M1)', () => {
  it('bumps the owner slots cache when a hold expires, without touching the row', async () => {
    const { jobs, invalidate, repository } = setup();

    const result = await jobs.expire({ holdId: HOLD, ownerId: OWNER });

    expect(invalidate).toHaveBeenCalledWith(OWNER);
    expect(repository.purgeEndedBefore).not.toHaveBeenCalled();
    expect(result).toEqual({ holdId: HOLD, ownerId: OWNER, version: 7 });
  });

  it('purges holds that ended (released or expired) before the cut-off', async () => {
    const { jobs, repository, logger } = setup(4);

    const result = await jobs.purge(30);

    expect(repository.purgeEndedBefore).toHaveBeenCalledWith(NOW - 30 * DAY_MS);
    expect(result).toEqual({ purgedCount: 4 });
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ purgedCount: 4, olderThanDays: 30 }),
      expect.any(String),
    );
  });
});
