import { createHash } from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

import type { PollEmailPayload } from '@scheduler/jobs';
import { createTokenCipher } from '@scheduler/shared/crypto';

import { createPollLifecycle } from '../poll-lifecycle';
import type { LifecyclePoll, PollLifecycleRepository } from '../poll-lifecycle';

const HOUR_MS = 3_600_000;
const NOW = Date.UTC(2026, 9, 15, 12);
const POLL = '0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90';
const cipher = createTokenCipher({ activeKeyId: 1, keys: new Map([[1, Buffer.alloc(32, 3)]]) });
const POLL_TOKEN = 'T'.repeat(43);
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

const poll = (overrides: Partial<LifecyclePoll> = {}): LifecyclePoll => ({
  id: POLL,
  ownerId: 'owner-1',
  ownerName: 'Asha Rao',
  ownerEmail: 'asha@example.test',
  title: 'Quarterly planning',
  status: 'OPEN',
  deadline: NOW + 24 * HOUR_MS,
  remindedAt: null,
  timeZone: 'UTC',
  encryptedToken: cipher.encrypt(POLL_TOKEN, `poll:${POLL}:token`),
  options: [
    { id: 'o1', start: Date.UTC(2026, 9, 19, 9), end: Date.UTC(2026, 9, 19, 10) },
    { id: 'o2', start: Date.UTC(2026, 9, 20, 9), end: Date.UTC(2026, 9, 20, 10) },
  ],
  voters: [
    {
      id: 'v1',
      name: 'Voted',
      email: 'voted@x.test',
      invited: true,
      votedAt: NOW - HOUR_MS,
      votes: [
        { optionId: 'o1', choice: 'NO' },
        { optionId: 'o2', choice: 'YES' },
      ],
    },
    { id: 'v2', name: 'Silent', email: 'silent@x.test', invited: true, votedAt: null, votes: [] },
    { id: 'v3', name: 'Walk-in', email: 'walkin@x.test', invited: false, votedAt: null, votes: [] },
  ],
  ...overrides,
});

function setup(stored: LifecyclePoll | null = poll(), { claimed = true, closed = true } = {}) {
  const repository: PollLifecycleRepository = {
    findPoll: vi.fn(() => Promise.resolve(stored)),
    claimReminder: vi.fn(() => Promise.resolve(claimed)),
    rotateEditToken: vi.fn(() => Promise.resolve()),
    close: vi.fn(() => Promise.resolve(closed)),
    releaseHolds: vi.fn(() => Promise.resolve(2)),
    openPolls: vi.fn(() => Promise.resolve([] as { id: string; deadline: number }[])),
  };
  const sendEmail = vi.fn((_payload: PollEmailPayload, _dedupeKey: string) => Promise.resolve());
  const push = vi.fn(() => Promise.resolve());
  const invalidate = vi.fn(() => Promise.resolve());
  const scheduleJobs = vi.fn(() => Promise.resolve());
  const lifecycle = createPollLifecycle({
    repository,
    cipher,
    clock: { now: () => NOW },
    webUrl: 'https://cal.example.test',
    sendEmail,
    push,
    invalidate,
    scheduleJobs,
    logger: { info: vi.fn(), warn: vi.fn() },
  });
  return { lifecycle, repository, sendEmail, push, invalidate, scheduleJobs };
}

describe('poll reminder (Phase 11 M5)', () => {
  it('emails only invitees who have not voted, each a fresh personal link, and tells the owner', async () => {
    const { lifecycle, repository, sendEmail, push } = setup();

    await lifecycle.remind(POLL);

    const kinds = sendEmail.mock.calls.map(([payload]) => [payload.kind, payload.to]);
    expect(kinds).toEqual([
      ['reminder', 'silent@x.test'],
      ['owner-closing', 'asha@example.test'],
    ]);
    const link = sendEmail.mock.calls[0]?.[0].data.link ?? '';
    const editToken = link.split(`/p/${POLL_TOKEN}/v/`)[1] ?? '';
    expect(repository.rotateEditToken).toHaveBeenCalledWith('v2', sha256(editToken));
    expect(sendEmail.mock.calls[1]?.[0].data).toMatchObject({
      link: `https://cal.example.test/app/polls/${POLL}`,
      summary: expect.stringContaining('1 of 3 voted') as unknown,
    });
    expect(push).toHaveBeenCalledTimes(1);
  });

  it('runs once: a reminder already claimed sends nothing', async () => {
    const { lifecycle, sendEmail } = setup(poll(), { claimed: false });

    await lifecycle.remind(POLL);

    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('skips polls that are no longer open', async () => {
    const { lifecycle, repository, sendEmail } = setup(poll({ status: 'FINALIZED' }));

    await lifecycle.remind(POLL);

    expect(repository.claimReminder).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });
});

describe('poll close (Phase 11 M5)', () => {
  it('closes at the deadline, frees the holds, bumps the cache and emails the owner the results', async () => {
    const { lifecycle, repository, invalidate, sendEmail } = setup(poll({ deadline: NOW }));

    await lifecycle.close(POLL);

    expect(repository.close).toHaveBeenCalledWith(POLL, NOW);
    expect(repository.releaseHolds).toHaveBeenCalledWith('owner-1', POLL, NOW);
    expect(invalidate).toHaveBeenCalledWith('owner-1');
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'owner-closed', to: 'asha@example.test' }),
      `poll-closed_${POLL}`,
    );
  });

  it('does nothing before the deadline (it moved) or when already closed', async () => {
    const early = setup(poll());
    const done = setup(poll({ deadline: NOW }), { closed: false });

    await early.lifecycle.close(POLL);
    await done.lifecycle.close(POLL);

    expect(early.repository.close).not.toHaveBeenCalled();
    expect(done.repository.releaseHolds).not.toHaveBeenCalled();
    expect(done.sendEmail).not.toHaveBeenCalled();
  });
});

describe('poll reconcile (Phase 11 M5)', () => {
  it('closes overdue open polls and schedules the rest again', async () => {
    const { lifecycle, repository, scheduleJobs } = setup(poll({ deadline: NOW - HOUR_MS }));
    vi.mocked(repository.openPolls).mockResolvedValueOnce([
      { id: POLL, deadline: NOW - HOUR_MS },
      { id: 'later', deadline: NOW + 48 * HOUR_MS },
    ]);

    await lifecycle.reconcile();

    expect(repository.close).toHaveBeenCalledWith(POLL, NOW);
    expect(scheduleJobs).toHaveBeenCalledWith('later', NOW + 48 * HOUR_MS);
    expect(scheduleJobs).toHaveBeenCalledTimes(1);
  });
});
