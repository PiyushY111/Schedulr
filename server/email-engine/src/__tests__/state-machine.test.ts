import { describe, expect, it } from 'vitest';

import { InvalidTransitionError } from '../errors';
import { canTransition, transition, TRANSITIONS } from '../state-machine';
import { EMAIL_STATUSES } from '../types';
import type { EmailStatus } from '../types';

import { fakeStore, fixedClock } from './fake-store';

const NOW = 1_790_000_000_000;
const pairs = EMAIL_STATUSES.flatMap((from) => EMAIL_STATUSES.map((to) => [from, to] as const));
const allowed = pairs.filter(([from, to]) => TRANSITIONS[from].includes(to));
const disallowed = pairs.filter(([from, to]) => !TRANSITIONS[from].includes(to));

describe('transition table', () => {
  it('matches the plan (Phase 7 M1)', () => {
    expect(allowed.map(([from, to]) => `${from}→${to}`).sort()).toEqual(
      [
        'QUEUED→SENDING',
        'QUEUED→SUPPRESSED',
        'QUEUED→CANCELLED',
        'SENDING→SENT',
        'SENDING→DEFERRED',
        'SENDING→BOUNCED',
        'SENDING→FAILED',
        'SENDING→QUEUED',
        'DEFERRED→SENDING',
        'DEFERRED→FAILED',
        'DEFERRED→CANCELLED',
        'DEFERRED→SUPPRESSED',
        'SENT→BOUNCED',
        'SENT→COMPLAINED',
      ].sort(),
    );
  });

  it.each(['BOUNCED', 'COMPLAINED', 'FAILED', 'SUPPRESSED', 'CANCELLED'] as const)(
    '%s is terminal',
    (status) => {
      expect(TRANSITIONS[status]).toEqual([]);
    },
  );

  it.each(allowed)('%s → %s is allowed and writes through the store', async (from, to) => {
    const store = fakeStore();

    const moved = await transition({ store, clock: fixedClock(NOW) }, 'id-1', [from], to);

    expect(moved).toBe(true);
    expect(canTransition(from, to)).toBe(true);
    expect(store.transition).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'id-1', from: [from], to, at: NOW }),
    );
  });

  it.each(disallowed)('%s → %s throws InvalidTransitionError, writes nothing', async (from, to) => {
    const store = fakeStore();

    await expect(transition({ store, clock: fixedClock(NOW) }, 'id-1', [from], to)).rejects.toThrow(
      InvalidTransitionError,
    );
    expect(store.transition).not.toHaveBeenCalled();
  });

  it('checks every source status, not just the first', async () => {
    const store = fakeStore();

    await expect(
      transition({ store, clock: fixedClock(NOW) }, 'id', ['QUEUED', 'SENT'], 'SENDING'),
    ).rejects.toThrow('SENT to SENDING');
  });
});

describe('timeline events', () => {
  const eventFor = async (from: EmailStatus[], to: EmailStatus, event?: 'THROTTLED') => {
    const store = fakeStore();
    await transition({ store, clock: fixedClock(NOW) }, 'id', from, to, {
      ...(event === undefined ? {} : { event }),
      detail: { smtpCode: 250 },
    });
    return store.transition.mock.calls[0]?.[0].event;
  };

  it('names the event after the new status', async () => {
    expect(await eventFor(['SENDING'], 'SENT')).toEqual({
      type: 'SENT',
      detail: { smtpCode: 250 },
    });
  });

  it('tells sync from async bounces', async () => {
    expect(await eventFor(['SENDING'], 'BOUNCED')).toMatchObject({ type: 'BOUNCED_SYNC' });
    expect(await eventFor(['SENT'], 'BOUNCED')).toMatchObject({ type: 'BOUNCED_ASYNC' });
  });

  it('records a recovery to QUEUED as REQUEUED', async () => {
    expect(await eventFor(['SENDING'], 'QUEUED')).toMatchObject({ type: 'REQUEUED' });
  });

  it('lets the caller name the event', async () => {
    expect(await eventFor(['SENDING'], 'DEFERRED', 'THROTTLED')).toMatchObject({
      type: 'THROTTLED',
    });
  });
});
