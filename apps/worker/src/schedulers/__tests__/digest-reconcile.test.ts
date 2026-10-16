import type { Queue } from 'bullmq';
import pino from 'pino';
import { describe, expect, it, vi } from 'vitest';

import {
  DIGEST_RECONCILE_BOOT_JOB_ID,
  DIGEST_RECONCILE_SCHEDULER_ID,
  registerDigestReconcile,
} from '../register';

describe('registerDigestReconcile (Phase 10 M5)', () => {
  it('reconciles digest schedulers nightly and once on boot', async () => {
    const upsertJobScheduler = vi.fn(() => Promise.resolve());
    const add = vi.fn(() => Promise.resolve());
    const queue = { upsertJobScheduler, add } as unknown as Queue;

    await registerDigestReconcile(queue, pino({ level: 'silent' }));

    expect(upsertJobScheduler).toHaveBeenCalledWith(
      DIGEST_RECONCILE_SCHEDULER_ID,
      { pattern: '45 2 * * *', tz: 'UTC' },
      { name: 'digest-reconcile', data: {}, opts: { removeOnComplete: true, removeOnFail: 100 } },
    );
    expect(add).toHaveBeenCalledWith(
      'digest-reconcile',
      {},
      { jobId: DIGEST_RECONCILE_BOOT_JOB_ID, removeOnComplete: true, removeOnFail: true },
    );
  });
});
