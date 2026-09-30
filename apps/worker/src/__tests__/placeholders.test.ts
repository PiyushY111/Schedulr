import type { Job } from 'bullmq';
import { describe, expect, it } from 'vitest';

import { remindersProcessor } from '../processors';

import { silentLogger } from './helpers';

describe('placeholder processors', () => {
  const context = {
    prisma: {} as never,
    logger: silentLogger,
  };

  const mockJob = { name: 'test', id: '123', data: {} } as Job;

  it('remindersProcessor returns noop', async () => {
    const res = await remindersProcessor(mockJob, context);
    expect(res).toEqual({ status: 'noop' });
  });
});
