import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createQueue, QueueName } from '@scheduler/jobs';
import { flushTestRedis } from '@scheduler/testing';

import { enqueueAuthEmail } from '../auth-mail';

let redis: Redis;

beforeAll(() => {
  redis = new Redis(inject('redisUrl'), { maxRetriesPerRequest: null });
});

afterAll(async () => {
  await redis.quit();
});

beforeEach(async () => {
  await flushTestRedis(redis);
});

const email = {
  kind: 'verify-email' as const,
  to: 'jane@example.com',
  data: { name: 'Jane', link: 'http://localhost:5173/auth/verify?token=t' },
  dedupeId: 'token-1',
};

describe('enqueueAuthEmail', () => {
  it('adds one send-auth job that is removed on completion and kept 1 day on failure', async () => {
    const queue = createQueue(QueueName.EMAIL, redis);

    await enqueueAuthEmail(queue, email);

    const [job] = await queue.getJobs(['waiting']);
    expect(job?.id).toBe('send-auth-verify-email-token-1');
    expect(job?.name).toBe('send-auth');
    expect(job?.opts).toMatchObject({
      attempts: 5,
      removeOnComplete: true,
      removeOnFail: { age: 86_400 },
    });
    await queue.close();
  });

  it('dedupes: enqueueing the same token twice leaves one job', async () => {
    const queue = createQueue(QueueName.EMAIL, redis);

    await enqueueAuthEmail(queue, email);
    await enqueueAuthEmail(queue, email);

    expect(await queue.getJobCounts('waiting')).toEqual({ waiting: 1 });
    await queue.close();
  });

  it('refuses any queue other than email', async () => {
    const queue = createQueue(QueueName.MAINTENANCE, redis);

    await expect(enqueueAuthEmail(queue, email)).rejects.toThrow(/"email" queue/);
    await queue.close();
  });

  it('rejects an invalid payload before it reaches Redis', async () => {
    const queue = createQueue(QueueName.EMAIL, redis);

    await expect(enqueueAuthEmail(queue, { ...email, to: 'nope' })).rejects.toThrow(/send-auth/);
    expect(await queue.getJobCounts('waiting')).toEqual({ waiting: 0 });
    await queue.close();
  });
});
