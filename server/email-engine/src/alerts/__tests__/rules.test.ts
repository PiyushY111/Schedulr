import { describe, expect, it } from 'vitest';

import { evaluateAlertRules, NO_SIGNALS } from '../rules';
import type { AlertSignals } from '../rules';

const HOUR = 3_600_000;
const signals = (overrides: Partial<AlertSignals> = {}): AlertSignals => ({
  ...NO_SIGNALS,
  ...overrides,
});
const keys = (input: AlertSignals) =>
  evaluateAlertRules(input).map((f) => `${f.key}:${f.severity}`);

describe('alert rules (Phase 10 M7)', () => {
  it('raises nothing on a healthy day', () => {
    expect(
      evaluateAlertRules(
        signals({ sent24h: 500, hardBounces24h: 3, delivered7d: 3000, complaints7d: 1 }),
      ),
    ).toEqual([]);
  });

  it('bounce rate: 6 % of 19 sent is too few to judge; 6 % of 40 is critical', () => {
    expect(keys(signals({ sent24h: 19, hardBounces24h: 2 }))).toEqual([]);
    expect(keys(signals({ sent24h: 40, hardBounces24h: 3 }))).toEqual(['bounce_rate:CRITICAL']);
  });

  it('bounce rate: exactly 5 % is still fine', () => {
    expect(keys(signals({ sent24h: 100, hardBounces24h: 5 }))).toEqual([]);
  });

  it('complaint rate: over 0.1 % of at least 100 delivered in 7 days', () => {
    expect(keys(signals({ delivered7d: 99, complaints7d: 5 }))).toEqual([]);
    expect(keys(signals({ delivered7d: 1000, complaints7d: 1 }))).toEqual([]);
    expect(keys(signals({ delivered7d: 1000, complaints7d: 2 }))).toEqual([
      'complaint_rate:CRITICAL',
    ]);
  });

  it('deferred backlog: more than 50 waiting, or the oldest past 2 h (critical past 12 h)', () => {
    expect(keys(signals({ deferredCount: 50, oldestDeferredAgeMs: HOUR }))).toEqual([]);
    expect(keys(signals({ deferredCount: 51 }))).toEqual(['deferred_backlog:WARNING']);
    expect(keys(signals({ deferredCount: 1, oldestDeferredAgeMs: 3 * HOUR }))).toEqual([
      'deferred_backlog:WARNING',
    ]);
    expect(keys(signals({ deferredCount: 1, oldestDeferredAgeMs: 13 * HOUR }))).toEqual([
      'deferred_backlog:CRITICAL',
    ]);
  });

  it('a listing on a blocklist is critical, one alert per zone', () => {
    expect(
      keys(
        signals({
          blocklists: [
            { zone: 'zen.spamhaus.org', listed: true },
            { zone: 'b.barracudacentral.org', listed: false },
          ],
        }),
      ),
    ).toEqual(['blocklist:zen.spamhaus.org:CRITICAL']);
  });

  it('DKIM: over 2 % failing in DMARC reports (3 days), or a self-check mismatch', () => {
    expect(keys(signals({ dmarcDkim: { total: 1000, failed: 20 } }))).toEqual([]);
    expect(keys(signals({ dmarcDkim: { total: 1000, failed: 21 } }))).toEqual([
      'dkim_failure:CRITICAL',
    ]);
    expect(keys(signals({ dkimSelfCheckOk: false }))).toEqual(['dkim_failure:CRITICAL']);
  });

  it('DNS: any failing required record is a warning', () => {
    expect(keys(signals({ dnsFailing: [{ domain: 'example.com', records: ['spf'] }] }))).toEqual([
      'dns_misconfigured:WARNING',
    ]);
  });

  it('puts the numbers behind a finding in its detail', () => {
    const [finding] = evaluateAlertRules(signals({ sent24h: 40, hardBounces24h: 3 }));

    expect(finding?.detail).toEqual({ sent: 40, hardBounces: 3, rate: 0.075, threshold: 0.05 });
  });
});
