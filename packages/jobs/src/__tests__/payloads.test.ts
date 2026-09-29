import { describe, expect, it } from 'vitest';

import { QUEUE_NAMES, QueueName } from '../names';
import { JobPayloadError, parseJobPayload } from '../payloads';

describe('queue names', () => {
  it('declares the Phase 1 queues', () => {
    expect([...QUEUE_NAMES].sort()).toEqual([
      'calendar-sync',
      'calendar-write',
      'email',
      'maintenance',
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
