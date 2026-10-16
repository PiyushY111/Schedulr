import type { Queue } from 'bullmq';
import pino from 'pino';
import { describe, expect, it, vi } from 'vitest';

import { EMAIL_STATS_SCHEDULER_ID, registerEmailStatsRollup } from '../register';

describe('registerEmailStatsRollup (Phase 10 M7)', () => {
  it('rolls up stats every 15 minutes under a stable id', async () => {
    const upsertJobScheduler = vi.fn(() => Promise.resolve());

    await registerEmailStatsRollup(
      { upsertJobScheduler } as unknown as Queue,
      pino({ level: 'silent' }),
    );

    expect(EMAIL_STATS_SCHEDULER_ID).toBe('email-stats:rollup');
    expect(upsertJobScheduler).toHaveBeenCalledWith(
      'email-stats:rollup',
      { every: 900_000 },
      { name: 'email-stats-rollup', data: {}, opts: { removeOnComplete: true, removeOnFail: 100 } },
    );
  });
});
