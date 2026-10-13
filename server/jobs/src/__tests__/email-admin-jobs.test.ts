import { describe, expect, it, vi } from 'vitest';

import { QueueName } from '../names';
import { parseJobPayload } from '../payloads';
import { enqueueResend, enqueueTestSend, resendJobId } from '../producers/email-admin';

const MESSAGE = '0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90';

const fakeQueue = () => ({
  name: QueueName.EMAIL,
  add: vi.fn((_name: string, _data: unknown, _opts?: object) => Promise.resolve({})),
});

describe('message-log jobs (Phase 10 M6)', () => {
  it('validates resend and test-send payloads', () => {
    expect(
      parseJobPayload(QueueName.EMAIL, 'resend-message', { messageId: MESSAGE, n: 2 }),
    ).toEqual({ messageId: MESSAGE, n: 2 });
    expect(() =>
      parseJobPayload(QueueName.EMAIL, 'resend-message', { messageId: 'nope', n: 1 }),
    ).toThrow();
    expect(
      parseJobPayload(QueueName.EMAIL, 'test-send', {
        template: 'booking.reminder',
        to: 'owner@example.test',
      }),
    ).toEqual({ template: 'booking.reminder', to: 'owner@example.test' });
    expect(() =>
      parseJobPayload(QueueName.EMAIL, 'test-send', { template: 'x', to: 'not-an-email' }),
    ).toThrow();
  });

  it('dedupes a resend by message and attempt number (a double click queues one)', async () => {
    const queue = fakeQueue();

    await enqueueResend(queue, { messageId: MESSAGE, n: 3 });

    expect(queue.add).toHaveBeenCalledWith(
      'resend-message',
      { messageId: MESSAGE, n: 3 },
      expect.objectContaining({ jobId: resendJobId(MESSAGE, 3) }),
    );
    expect(resendJobId(MESSAGE, 3)).toBe(`resend_${MESSAGE}_3`);
  });

  it('queues a test send without a fixed id', async () => {
    const queue = fakeQueue();

    await enqueueTestSend(queue, { template: 'booking.reminder', to: 'owner@example.test' });

    const [name, data, opts] = queue.add.mock.calls[0] ?? [];
    expect([name, data]).toEqual([
      'test-send',
      { template: 'booking.reminder', to: 'owner@example.test' },
    ]);
    expect(opts).not.toHaveProperty('jobId');
  });
});
