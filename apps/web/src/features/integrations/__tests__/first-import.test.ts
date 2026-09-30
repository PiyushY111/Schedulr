import { describe, expect, it } from 'vitest';

import type { IntegrationsView } from '@scheduler/shared';

import { calendarFixture, connectionFixture, noIntegrations } from '../../../test/fixtures.ts';
import { firstImportDelay, isFirstImportRunning } from '../api.ts';

const view = (connections: IntegrationsView['connections']): IntegrationsView => ({
  ...noIntegrations,
  connections,
});

describe('first import polling', () => {
  it('runs right after connecting, before the calendar list has arrived', () => {
    expect(isFirstImportRunning(view([connectionFixture({ calendars: [] })]))).toBe(true);
  });

  it('runs while a calendar that blocks time was never imported', () => {
    const pending = calendarFixture({ checkConflicts: true, lastSyncedAt: null });
    expect(isFirstImportRunning(view([connectionFixture({ calendars: [pending] })]))).toBe(true);
  });

  it('stops once imported, and for broken or absent connections', () => {
    expect(isFirstImportRunning(view([connectionFixture()]))).toBe(false);
    expect(
      isFirstImportRunning(view([connectionFixture({ status: 'NEEDS_RECONNECT', calendars: [] })])),
    ).toBe(false);
    expect(isFirstImportRunning(view([]))).toBe(false);
    expect(isFirstImportRunning(undefined)).toBe(false);
  });

  it('polls every 3 s for 2 minutes from when the import started', () => {
    const start = 1_000_000;

    expect(firstImportDelay(start, start)).toBe(3_000);
    expect(firstImportDelay(start, start + 119_000)).toBe(3_000);
    expect(firstImportDelay(start, start + 120_000)).toBe(false);
  });
});
