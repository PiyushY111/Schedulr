import type { Job } from 'bullmq';
import { describe, expect, it } from 'vitest';

import {
  calendarSyncProcessor,
  calendarWriteProcessor,
  emailProcessor,
  remindersProcessor,
} from '../processors';

import { silentLogger } from './helpers';

describe('placeholder processors', () => {
  const context = {
    prisma: {} as never,
    logger: silentLogger,
  };

  const mockJob = { name: 'test', id: '123', data: {} } as Job;

  it('emailProcessor returns noop', async () => {
    const res = await emailProcessor(mockJob, context);
    expect(res).toEqual({ status: 'noop' });
  });

  it('remindersProcessor returns noop', async () => {
    const res = await remindersProcessor(mockJob, context);
    expect(res).toEqual({ status: 'noop' });
  });

  it('calendarSyncProcessor returns noop', async () => {
    const res = await calendarSyncProcessor(mockJob, context);
    expect(res).toEqual({ status: 'noop' });
  });

  it('calendarWriteProcessor returns noop', async () => {
    const res = await calendarWriteProcessor(mockJob, context);
    expect(res).toEqual({ status: 'noop' });
  });
});
