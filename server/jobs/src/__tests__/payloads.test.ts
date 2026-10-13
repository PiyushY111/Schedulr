import { describe, expect, it } from 'vitest';

import { QUEUE_NAMES, QueueName } from '../names';
import { JobPayloadError, parseJobPayload } from '../payloads';

describe('queue names', () => {
  it('declares the queues (Phase 1, the Phase 6 outbox relay, Phase 10 notifications)', () => {
    expect([...QUEUE_NAMES].sort()).toEqual([
      'calendar-sync',
      'calendar-write',
      'domain-events',
      'email',
      'email-delivery',
      'email-domain',
      'maintenance',
      'notifications',
      'reminders',
    ]);
  });
});

describe('parseJobPayload', () => {
  it('accepts a valid purge-dead-letters payload', () => {
    const payload = parseJobPayload(QueueName.MAINTENANCE, 'purge-dead-letters', {
      olderThanDays: 30,
    });

    expect(payload).toEqual({ olderThanDays: 30 });
  });

  it('accepts a valid purge-verification-tokens payload', () => {
    expect(
      parseJobPayload(QueueName.MAINTENANCE, 'purge-verification-tokens', { olderThanDays: 7 }),
    ).toEqual({ olderThanDays: 7 });
  });

  it('accepts a valid purge-expired-sessions payload', () => {
    expect(
      parseJobPayload(QueueName.MAINTENANCE, 'purge-expired-sessions', { olderThanDays: 30 }),
    ).toEqual({ olderThanDays: 30 });
  });

  it.each([{}, { olderThanDays: 0 }, { olderThanDays: 366 }])(
    'rejects purge-expired-sessions payload %j',
    (data) => {
      expect(() => parseJobPayload(QueueName.MAINTENANCE, 'purge-expired-sessions', data)).toThrow(
        JobPayloadError,
      );
    },
  );

  describe('email/send-auth', () => {
    const valid = {
      kind: 'verify-email',
      to: 'jane@example.com',
      data: { name: 'Jane', link: 'http://localhost:5173/auth/verify?token=abc' },
    };

    it('accepts a valid payload', () => {
      expect(parseJobPayload(QueueName.EMAIL, 'send-auth', valid)).toEqual(valid);
    });

    it.each([
      ['an unknown kind', { ...valid, kind: 'welcome' }],
      ['a bad address', { ...valid, to: 'nope' }],
      ['a non-http link', { ...valid, data: { name: 'J', link: 'javascript:alert(1)' } }],
      ['a missing name', { ...valid, data: {} }],
      ['extra keys', { ...valid, extra: true }],
    ])('rejects %s', (_label, data) => {
      expect(() => parseJobPayload(QueueName.EMAIL, 'send-auth', data)).toThrow(JobPayloadError);
    });
  });

  it('accepts an empty heartbeat payload', () => {
    expect(parseJobPayload(QueueName.MAINTENANCE, 'heartbeat', {})).toEqual({});
  });

  it.each([
    {},
    { olderThanDays: 0 },
    { olderThanDays: 1.5 },
    { olderThanDays: '30' },
    { olderThanDays: 400 },
  ])('rejects purge-dead-letters payload %j', (data) => {
    expect(() => parseJobPayload(QueueName.MAINTENANCE, 'purge-dead-letters', data)).toThrow(
      JobPayloadError,
    );
  });

  it('rejects unexpected keys', () => {
    expect(() => parseJobPayload(QueueName.MAINTENANCE, 'heartbeat', { extra: true })).toThrow(
      JobPayloadError,
    );
  });

  it('describes the queue, job and problem in the error', () => {
    try {
      parseJobPayload(QueueName.MAINTENANCE, 'purge-dead-letters', {});
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(JobPayloadError);
      const payloadError = error as JobPayloadError;
      expect(payloadError.queue).toBe('maintenance');
      expect(payloadError.jobName).toBe('purge-dead-letters');
      expect(payloadError.message).toContain('maintenance/purge-dead-letters');
      expect(payloadError.message).toContain('olderThanDays');
    }
  });

  it('rejects a job name the queue does not define', () => {
    expect(() => parseJobPayload(QueueName.EMAIL, 'nope' as never, {})).toThrow(
      /Unknown job email\/nope/,
    );
  });
});
