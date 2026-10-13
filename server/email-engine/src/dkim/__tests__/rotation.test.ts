import { describe, expect, it } from 'vitest';

import type { CheckResult } from '../../domain/dns-check';
import {
  canCancelRotation,
  MIN_VERIFYING_RESOLVERS,
  nextSelector,
  planRotation,
  RETIRE_AFTER_MS,
  startRotationCheck,
  verifiedEverywhere,
} from '../rotation';
import type { RotationKey } from '../rotation';

const NOW = Date.UTC(2026, 9, 13, 12);
const DAY = 86_400_000;

const key = (overrides: Partial<RotationKey>): RotationKey => ({
  id: 'k1',
  selector: 's2026a',
  status: 'ACTIVE',
  retireAfter: null,
  ...overrides,
});

const pass: CheckResult = { check: 'dkim', status: 'pass', detail: '' };
const fail: CheckResult = { check: 'dkim', status: 'fail', detail: 'no DKIM key' };

describe('nextSelector', () => {
  it('names the key after the UTC month, with a suffix when taken', () => {
    expect(nextSelector([], NOW)).toBe('s202610');
    expect(nextSelector(['s202610'], NOW)).toBe('s202610b');
    expect(nextSelector(['s202610', 's202610b'], NOW)).toBe('s202610c');
  });
});

describe('startRotationCheck', () => {
  it('allows a rotation when one key is active and none is pending', () => {
    expect(startRotationCheck([key({})])).toEqual({ ok: true });
  });

  it('refuses a second pending key, or a domain without an active key', () => {
    expect(startRotationCheck([key({}), key({ id: 'k2', status: 'PENDING_DNS' })])).toEqual({
      ok: false,
      reason: 'rotation_in_progress',
    });
    expect(startRotationCheck([key({ status: 'RETIRED' })])).toEqual({
      ok: false,
      reason: 'no_active_key',
    });
  });
});

describe('verifiedEverywhere', () => {
  it('needs every resolver, and at least two, to serve the exact key', () => {
    expect(MIN_VERIFYING_RESOLVERS).toBe(2);
    expect(verifiedEverywhere([pass, pass])).toBe(true);
    expect(verifiedEverywhere([pass, fail])).toBe(false);
    expect(verifiedEverywhere([pass])).toBe(false);
  });
});

describe('planRotation', () => {
  const active = key({ id: 'old', selector: 's2026a' });
  const pending = key({ id: 'new', selector: 's202610', status: 'PENDING_DNS' });

  it('waits while the new key is not published yet', () => {
    expect(planRotation({ keys: [active, pending], verified: new Set(), now: NOW })).toEqual([]);
  });

  it('activates the verified key and retires the old one in 7 days, in one step', () => {
    const steps = planRotation({ keys: [active, pending], verified: new Set(['new']), now: NOW });

    expect(RETIRE_AFTER_MS).toBe(7 * DAY);
    expect(steps).toEqual([
      { kind: 'activate', keyId: 'new', retiring: ['old'], retireAfter: NOW + 7 * DAY },
    ]);
  });

  it('retires a RETIRING key once its time is up, and not before', () => {
    const retiring = key({ id: 'old', status: 'RETIRING', retireAfter: NOW - 1 });
    const early = key({ id: 'old', status: 'RETIRING', retireAfter: NOW + DAY });

    expect(planRotation({ keys: [retiring], verified: new Set(), now: NOW })).toEqual([
      { kind: 'retire', keyId: 'old' },
    ]);
    expect(planRotation({ keys: [early], verified: new Set(), now: NOW })).toEqual([]);
  });

  it('never leaves two ACTIVE keys: every active key is retired by an activation', () => {
    const second = key({ id: 'stray', selector: 's2025z' });
    const [step] = planRotation({
      keys: [active, second, pending],
      verified: new Set(['new']),
      now: NOW,
    });

    expect(step).toMatchObject({ kind: 'activate', retiring: ['old', 'stray'] });
  });
});

describe('canCancelRotation', () => {
  it('only cancels a key still waiting for DNS', () => {
    expect(canCancelRotation(key({ status: 'PENDING_DNS' }))).toBe(true);
    for (const status of ['ACTIVE', 'RETIRING', 'RETIRED'] as const) {
      expect(canCancelRotation(key({ status }))).toBe(false);
    }
  });
});
