import type { Queue } from 'bullmq';
import pino from 'pino';
import { describe, expect, it, vi } from 'vitest';

import { EMAIL_RETENTION_SCHEDULER_ID, registerEmailRetention } from '../register';

describe('registerEmailRetention (Phase 10 M8)', () => {
  it('purges old email bodies daily at 03:30 UTC under a stable id', async () => {
    const upsertJobScheduler = vi.fn(() => Promise.resolve());

    await registerEmailRetention(
      { upsertJobScheduler } as unknown as Queue,
      pino({ level: 'silent' }),
    );

    expect(EMAIL_RETENTION_SCHEDULER_ID).toBe('email:retention');
    expect(upsertJobScheduler).toHaveBeenCalledWith(
      'email:retention',
      { pattern: '30 3 * * *', tz: 'UTC' },
      {
        name: 'email-body-retention',
        data: {},
        opts: { removeOnComplete: true, removeOnFail: 100 },
      },
    );
  });
});
