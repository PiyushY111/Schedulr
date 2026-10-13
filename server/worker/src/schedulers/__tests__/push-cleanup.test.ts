import type { Queue } from 'bullmq';
import { pino } from 'pino';
import { describe, expect, it, vi } from 'vitest';

import { PUSH_CLEANUP_SCHEDULER_ID, registerPushCleanup } from '../register';

describe('registerPushCleanup (Phase 10 M4)', () => {
  it('runs push-cleanup daily under a stable scheduler id', async () => {
    const upsertJobScheduler = vi.fn(() => Promise.resolve());
    const queue = { upsertJobScheduler } as unknown as Queue;

    await registerPushCleanup(queue, pino({ level: 'silent' }));

    expect(upsertJobScheduler).toHaveBeenCalledWith(
      PUSH_CLEANUP_SCHEDULER_ID,
      { pattern: '15 4 * * *', tz: 'UTC' },
      { name: 'push-cleanup', data: {}, opts: { removeOnComplete: true, removeOnFail: 100 } },
    );
  });
});
