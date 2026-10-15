import { describe, expect, it, vi } from 'vitest';

import { QueueName } from '../names';
import { JobPayloadError, parseJobPayload } from '../payloads';
import {
  cancelPollJobs,
  pollCloseJobId,
  pollReminderJobId,
  POLL_REMINDER_LEAD_MS,
  schedulePollJobs,
} from '../producers/poll-lifecycle';

const POLL = '0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90';
const HOUR_MS = 3_600_000;
const NOW = Date.UTC(2026, 9, 14, 12);

function fakeQueue() {
  return {
    name: QueueName.MAINTENANCE,
    add: vi.fn(() => Promise.resolve({})),
    remove: vi.fn(() => Promise.resolve(1)),
  };
}

describe('poll lifecycle jobs (Phase 11 M5)', () => {
  it('validates the payloads', () => {
    expect(parseJobPayload(QueueName.MAINTENANCE, 'poll-reminder', { pollId: POLL })).toEqual({
      pollId: POLL,
    });
    expect(parseJobPayload(QueueName.MAINTENANCE, 'poll-close', { pollId: POLL })).toEqual({
      pollId: POLL,
    });
    expect(parseJobPayload(QueueName.MAINTENANCE, 'poll-reconcile', {})).toEqual({});
    expect(() => parseJobPayload(QueueName.MAINTENANCE, 'poll-close', {})).toThrow(JobPayloadError);
  });

  it('uses deterministic ids without ":" (BullMQ refuses it)', () => {
    expect(pollReminderJobId(POLL)).toBe(`poll-reminder_${POLL}`);
    expect(pollCloseJobId(POLL)).toBe(`poll-close_${POLL}`);
  });

  it('reminds a day before the deadline and closes at it, replacing earlier jobs', async () => {
    const queue = fakeQueue();
    const deadline = NOW + 3 * 24 * HOUR_MS;

    await schedulePollJobs(queue, { pollId: POLL, deadline }, NOW);

    expect(queue.remove).toHaveBeenCalledWith(pollReminderJobId(POLL));
    expect(queue.remove).toHaveBeenCalledWith(pollCloseJobId(POLL));
    expect(queue.add).toHaveBeenCalledWith(
      'poll-reminder',
      { pollId: POLL },
      expect.objectContaining({
        jobId: pollReminderJobId(POLL),
        delay: deadline - POLL_REMINDER_LEAD_MS - NOW,
      }),
    );
    expect(queue.add).toHaveBeenCalledWith(
      'poll-close',
      { pollId: POLL },
      expect.objectContaining({ jobId: pollCloseJobId(POLL), delay: deadline - NOW }),
    );
  });

  it('skips the reminder when it would be less than an hour away', async () => {
    const queue = fakeQueue();

    await schedulePollJobs(
      queue,
      { pollId: POLL, deadline: NOW + 24 * HOUR_MS + HOUR_MS / 2 },
      NOW,
    );

    expect(queue.add).toHaveBeenCalledTimes(1);
    expect(queue.add).toHaveBeenCalledWith('poll-close', expect.anything(), expect.anything());
  });

  it('removes both jobs when the poll is cancelled or finalized', async () => {
    const queue = fakeQueue();

    await cancelPollJobs(queue, POLL);

    expect(queue.remove.mock.calls).toEqual([[pollReminderJobId(POLL)], [pollCloseJobId(POLL)]]);
  });
});

describe('poll emails (Phase 11 M5 kinds)', () => {
  const data = {
    name: 'Sam',
    pollTitle: 'Planning',
    hostName: 'Asha',
    deadline: '2026-10-16T12:00:00Z',
    timeZone: 'UTC',
  };

  it('needs the chosen time for "finalized" and a link for reminders and owner mail', () => {
    expect(
      parseJobPayload(QueueName.EMAIL, 'poll-email', {
        kind: 'finalized',
        to: 's@x.test',
        data: { ...data, startUtc: '2026-10-19T09:00:00Z', endUtc: '2026-10-19T10:00:00Z' },
      }),
    ).toMatchObject({ kind: 'finalized' });
    expect(() =>
      parseJobPayload(QueueName.EMAIL, 'poll-email', { kind: 'finalized', to: 's@x.test', data }),
    ).toThrow(JobPayloadError);
    expect(() =>
      parseJobPayload(QueueName.EMAIL, 'poll-email', { kind: 'reminder', to: 's@x.test', data }),
    ).toThrow(JobPayloadError);
  });
});
