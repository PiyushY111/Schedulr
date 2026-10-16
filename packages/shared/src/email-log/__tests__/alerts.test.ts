import { describe, expect, it } from 'vitest';

import { alertsQuerySchema, describeAlert, emailStatsQuerySchema } from '../alerts';

describe('describeAlert (Phase 10 M7)', () => {
  it('says what is wrong in numbers, with a runbook anchor', () => {
    expect(describeAlert('bounce_rate', { sent: 40, hardBounces: 3, rate: 0.075 })).toEqual({
      title: 'Bounce rate is high',
      summary: '3 of 40 emails (7.5%) hard-bounced in the last 24 hours.',
      runbook: 'bounce-rate',
    });
    expect(describeAlert('deferred_backlog', { deferred: 61, oldestAgeMinutes: 150 })).toEqual({
      title: 'Emails are waiting to be delivered',
      summary: '61 emails are being retried; the oldest has waited 2 h 30 min.',
      runbook: 'deferred-backlog',
    });
  });

  it('names the blocklist zone', () => {
    expect(describeAlert('blocklist:zen.spamhaus.org', { zone: 'zen.spamhaus.org' }).title).toBe(
      'Sending IP is listed on zen.spamhaus.org',
    );
  });

  it('falls back for keys it does not know', () => {
    expect(describeAlert('something_new', {})).toEqual({
      title: 'Email delivery needs attention',
      summary: 'Open the email overview for details.',
      runbook: null,
    });
  });
});

describe('stats and alerts queries', () => {
  it('takes a UTC date range and a grouping', () => {
    expect(emailStatsQuerySchema.parse({ from: '2026-10-01', to: '2026-10-07' })).toEqual({
      from: '2026-10-01',
      to: '2026-10-07',
      groupBy: 'day',
    });
    expect(emailStatsQuerySchema.safeParse({ from: '2026-10-07', to: '2026-10-01' }).success).toBe(
      false,
    );
    expect(emailStatsQuerySchema.safeParse({ from: '2026-01-01', to: '2026-12-31' }).success).toBe(
      false,
    );
  });

  it('filters alerts by state, open by default', () => {
    expect(alertsQuerySchema.parse({})).toEqual({ state: 'open' });
  });
});
