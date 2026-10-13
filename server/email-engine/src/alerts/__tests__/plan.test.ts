import { describe, expect, it } from 'vitest';

import { ALERT_COOLDOWN_MS, planAlerts } from '../plan';
import type { OpenAlert } from '../plan';
import type { AlertFinding } from '../rules';

const NOW = Date.UTC(2026, 9, 13, 12);
const HOUR = 3_600_000;

const finding = (severity: AlertFinding['severity'] = 'CRITICAL'): AlertFinding => ({
  key: 'bounce_rate',
  severity,
  detail: { rate: 0.08 },
});

const open = (overrides: Partial<OpenAlert> = {}): OpenAlert => ({
  id: 'a1',
  key: 'bounce_rate',
  severity: 'CRITICAL',
  cleanRuns: 0,
  notifiedAt: NOW - HOUR,
  ...overrides,
});

describe('planAlerts (Phase 10 M7)', () => {
  it('opens a new alert and notifies', () => {
    const plan = planAlerts({ open: [], findings: [finding()], lastNotified: {}, now: NOW });

    expect(plan.open).toEqual([{ ...finding(), notify: true }]);
    expect(plan.update).toEqual([]);
    expect(plan.resolve).toEqual([]);
  });

  it('keeps one alert while the condition holds (no duplicate, no new notification)', () => {
    const plan = planAlerts({
      open: [open({ cleanRuns: 1 })],
      findings: [finding()],
      lastNotified: {},
      now: NOW,
    });

    expect(plan.open).toEqual([]);
    expect(plan.update).toEqual([
      { id: 'a1', severity: 'CRITICAL', detail: { rate: 0.08 }, cleanRuns: 0, notify: false },
    ]);
  });

  it('resolves only after two clean evaluations in a row', () => {
    const first = planAlerts({ open: [open()], findings: [], lastNotified: {}, now: NOW });
    const second = planAlerts({
      open: [open({ cleanRuns: 1 })],
      findings: [],
      lastNotified: {},
      now: NOW,
    });

    expect(first.resolve).toEqual([]);
    expect(first.update).toEqual([{ id: 'a1', severity: 'CRITICAL', cleanRuns: 1, notify: false }]);
    expect(second.resolve).toEqual(['a1']);
  });

  it('notifies again when a warning escalates to critical', () => {
    const plan = planAlerts({
      open: [open({ severity: 'WARNING' })],
      findings: [finding('CRITICAL')],
      lastNotified: {},
      now: NOW,
    });

    expect(plan.update).toEqual([
      { id: 'a1', severity: 'CRITICAL', detail: { rate: 0.08 }, cleanRuns: 0, notify: true },
    ]);
  });

  it('does not notify a re-opened alert within 6 h of the last notice for that key', () => {
    const recent = planAlerts({
      open: [],
      findings: [finding()],
      lastNotified: { bounce_rate: { at: NOW - ALERT_COOLDOWN_MS + HOUR, severity: 'CRITICAL' } },
      now: NOW,
    });
    const later = planAlerts({
      open: [],
      findings: [finding()],
      lastNotified: { bounce_rate: { at: NOW - ALERT_COOLDOWN_MS - 1, severity: 'CRITICAL' } },
      now: NOW,
    });

    expect(recent.open[0]?.notify).toBe(false);
    expect(later.open[0]?.notify).toBe(true);
  });

  it('the cooldown never hides a more severe alert than the one last notified', () => {
    const plan = planAlerts({
      open: [],
      findings: [finding('CRITICAL')],
      lastNotified: { bounce_rate: { at: NOW - HOUR, severity: 'WARNING' } },
      now: NOW,
    });

    expect(plan.open[0]?.notify).toBe(true);
  });

  it('a lower severity while open keeps the alert at its level (de-escalates quietly)', () => {
    const plan = planAlerts({
      open: [open()],
      findings: [finding('WARNING')],
      lastNotified: {},
      now: NOW,
    });

    expect(plan.update[0]).toMatchObject({ severity: 'WARNING', notify: false, cleanRuns: 0 });
  });
});
