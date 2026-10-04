import { describe, expect, it, vi } from 'vitest';

import { fromIsoUtc } from '@scheduler/scheduling';

import { assessDrift, settleDrift } from '../booking-drift';
import type { DriftBooking, DriftDeps, GoogleObservation } from '../booking-drift';

/** Phase 9 M3 `booking-drift`: shared by incremental sync (instant) and reconciliation. */
const at = fromIsoUtc;
const START = at('2026-10-06T10:00:00Z');
const END = at('2026-10-06T10:30:00Z');

const booking = (overrides: Partial<DriftBooking> = {}): DriftBooking => ({
  id: 'b1',
  externalEventId: 'sch1',
  start: START,
  end: END,
  version: 2,
  needsAttention: null,
  ...overrides,
});

const present = (overrides: Partial<Extract<GoogleObservation, { kind: 'present' }>> = {}) =>
  ({ kind: 'present', start: START, end: END, bookingVersion: 2, ...overrides }) as const;

describe('assessDrift', () => {
  it('leaves a booking alone while Google matches it', () => {
    expect(assessDrift(booking(), present())).toEqual({ action: 'none' });
  });

  it('flags a deleted event', () => {
    expect(assessDrift(booking(), { kind: 'gone' })).toEqual({
      action: 'flag',
      reason: 'GOOGLE_EVENT_DELETED',
      detail: { googleStartUtc: null, googleEndUtc: null },
    });
  });

  it('flags a moved event with where Google has it now', () => {
    const moved = present({ start: at('2026-10-06T15:00:00Z'), end: at('2026-10-06T15:30:00Z') });

    expect(assessDrift(booking(), moved)).toEqual({
      action: 'flag',
      reason: 'GOOGLE_EVENT_MOVED',
      detail: { googleStartUtc: '2026-10-06T15:00:00Z', googleEndUtc: '2026-10-06T15:30:00Z' },
    });
  });

  it('clears an earlier flag once Google matches the booking again', () => {
    expect(assessDrift(booking({ needsAttention: 'GOOGLE_EVENT_MOVED' }), present())).toEqual({
      action: 'clear',
    });
  });

  it('ignores an event our own pending write has not caught up with yet (older version)', () => {
    const stale = present({ start: at('2026-10-06T09:00:00Z'), bookingVersion: 1 });

    expect(assessDrift(booking({ version: 2 }), stale)).toEqual({ action: 'none' });
  });

  it('compares when the event carries no version (written before versions existed)', () => {
    const moved = present({ start: at('2026-10-06T09:00:00Z'), bookingVersion: null });

    expect(assessDrift(booking(), moved)).toMatchObject({ reason: 'GOOGLE_EVENT_MOVED' });
  });
});

describe('settleDrift', () => {
  function setup() {
    const repository = {
      markNeedsAttention: vi.fn(() => Promise.resolve(true)),
      clearNeedsAttention: vi.fn(() => Promise.resolve()),
    };
    const notify = vi.fn(() => Promise.resolve());
    const deps: DriftDeps = { repository, notify };
    return { deps, repository, notify };
  }

  it('flags and notifies the owner once per new reason, never touching the booking itself', async () => {
    const { deps, repository, notify } = setup();

    const result = await settleDrift(deps, [
      { booking: booking({ id: 'a' }), observed: { kind: 'gone' } },
      {
        booking: booking({ id: 'b', needsAttention: 'GOOGLE_EVENT_MOVED' }),
        observed: present({ start: at('2026-10-06T16:00:00Z') }),
      },
    ]);

    expect(result).toEqual({ flagged: 2, cleared: 0 });
    expect(repository.markNeedsAttention).toHaveBeenCalledTimes(2);
    // b was already flagged MOVED: its detail is refreshed, but no second email.
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith({
      bookingId: 'a',
      reason: 'GOOGLE_EVENT_DELETED',
      detail: { googleStartUtc: null, googleEndUtc: null },
    });
  });

  it('does not notify when the booking stopped being active meanwhile', async () => {
    const { deps, repository, notify } = setup();
    repository.markNeedsAttention.mockResolvedValueOnce(false);

    const result = await settleDrift(deps, [{ booking: booking(), observed: { kind: 'gone' } }]);

    expect(result).toEqual({ flagged: 0, cleared: 0 });
    expect(notify).not.toHaveBeenCalled();
  });

  it('clears restored bookings', async () => {
    const { deps, repository } = setup();

    const result = await settleDrift(deps, [
      { booking: booking({ needsAttention: 'GOOGLE_EVENT_DELETED' }), observed: present() },
    ]);

    expect(result).toEqual({ flagged: 0, cleared: 1 });
    expect(repository.clearNeedsAttention).toHaveBeenCalledWith('b1');
  });
});
