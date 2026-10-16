import { describe, expect, it, vi } from 'vitest';

import { MAILER_QUEUE_NAMES, QueueName, WORKER_QUEUE_NAMES } from '../names';
import { JobPayloadError, parseJobPayload } from '../payloads';
import {
  emailJobIds,
  enqueueDelivery,
  enqueueInbound,
  hasPendingDelivery,
} from '../producers/email';

const MESSAGE_ID = '0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90';

function fakeEmailQueue(state?: string) {
  const job =
    state === undefined
      ? undefined
      : {
          getState: vi.fn().mockResolvedValue(state),
          remove: vi.fn().mockResolvedValue(undefined),
        };
  return {
    job,
    queue: {
      name: QueueName.EMAIL_DELIVERY,
      add: vi.fn().mockResolvedValue({ id: emailJobIds.deliver(MESSAGE_ID) }),
      getJob: vi.fn().mockResolvedValue(job),
    },
  };
}

describe('email job payloads', () => {
  it('delivery jobs live on the mailer-only queue', () => {
    expect(MAILER_QUEUE_NAMES).toEqual(['email-delivery', 'email-domain']);
    expect(WORKER_QUEUE_NAMES).not.toContain('email-delivery');
    expect(WORKER_QUEUE_NAMES).toContain('email');
  });

  it('deliver carries only a message id', () => {
    expect(parseJobPayload(QueueName.EMAIL_DELIVERY, 'deliver', { messageId: MESSAGE_ID })).toEqual(
      {
        messageId: MESSAGE_ID,
      },
    );
    expect(() => parseJobPayload(QueueName.EMAIL_DELIVERY, 'deliver', { messageId: 'x' })).toThrow(
      JobPayloadError,
    );
  });

  it('inbound carries the raw message, the peer address and when it arrived', () => {
    const payload = {
      raw: 'From: a@b\r\n\r\nhi',
      rcpt: 'b+abc-def@bounce.example.com',
      remoteIp: '203.0.113.7',
      receivedAt: '2026-10-04T10:00:00Z',
    };

    expect(parseJobPayload(QueueName.EMAIL_DELIVERY, 'inbound', payload)).toEqual(payload);
    expect(() =>
      parseJobPayload(QueueName.EMAIL_DELIVERY, 'inbound', { ...payload, remoteIp: 'nope' }),
    ).toThrow(JobPayloadError);
  });

  it('sweep-outbox is empty', () => {
    expect(parseJobPayload(QueueName.EMAIL, 'sweep-outbox', {})).toEqual({});
  });
});

describe('enqueueDelivery', () => {
  it('adds one deliver job with a deterministic id, priority and delay', async () => {
    const { queue } = fakeEmailQueue();

    await enqueueDelivery(queue, MESSAGE_ID, { priority: 2, delayMs: 5000 });

    expect(queue.add).toHaveBeenCalledWith(
      'deliver',
      { messageId: MESSAGE_ID },
      expect.objectContaining({ jobId: `deliver_${MESSAGE_ID}`, priority: 2, delay: 5000 }),
    );
  });

  it.each(['waiting', 'delayed', 'active', 'prioritized'])(
    'is a no-op while a %s job exists',
    async (state) => {
      const { queue, job } = fakeEmailQueue(state);

      await enqueueDelivery(queue, MESSAGE_ID, { priority: 1 });

      expect(queue.add).not.toHaveBeenCalled();
      expect(job?.remove).not.toHaveBeenCalled();
    },
  );

  it('replaces a finished job so the message can be delivered again', async () => {
    const { queue, job } = fakeEmailQueue('failed');

    await enqueueDelivery(queue, MESSAGE_ID, { priority: 3 });

    expect(job?.remove).toHaveBeenCalled();
    expect(queue.add).toHaveBeenCalledTimes(1);
  });
});

describe('enqueueInbound', () => {
  it('validates and adds an inbound job with retries', async () => {
    const { queue } = fakeEmailQueue();
    const payload = {
      raw: 'x',
      rcpt: 'fbl@bounce.example.com',
      remoteIp: '::1',
      receivedAt: '2026-10-04T10:00:00Z',
    };

    await enqueueInbound(queue, payload);

    expect(queue.add).toHaveBeenCalledWith(
      'inbound',
      payload,
      expect.objectContaining({ attempts: 3 }),
    );
  });
});

describe('hasPendingDelivery', () => {
  it.each([
    [undefined, false],
    ['waiting', true],
    ['delayed', true],
    ['completed', false],
    ['failed', false],
  ])('job state %s → %s', async (state, expected) => {
    const { queue } = fakeEmailQueue(state);

    expect(await hasPendingDelivery(queue, MESSAGE_ID)).toBe(expected);
  });
});
