import { describe, expect, it, vi } from 'vitest';

import { enqueue } from '../create-queue';
import { QueueName } from '../names';
import { JobPayloadError } from '../payloads';

const fakeQueue = () => ({
  name: QueueName.MAINTENANCE,
  add: vi.fn().mockResolvedValue({ id: '1' }),
});

describe('enqueue', () => {
  it('validates the payload and adds the job', async () => {
    const queue = fakeQueue();

    await enqueue(queue, 'purge-dead-letters', { olderThanDays: 30 }, { jobId: 'purge' });

    expect(queue.add).toHaveBeenCalledWith(
      'purge-dead-letters',
      { olderThanDays: 30 },
      { jobId: 'purge' },
    );
  });

  it('never adds a job with an invalid payload', async () => {
    const queue = fakeQueue();

    await expect(enqueue(queue, 'purge-dead-letters', { olderThanDays: -1 })).rejects.toThrow(
      JobPayloadError,
    );
    expect(queue.add).not.toHaveBeenCalled();
  });
});
