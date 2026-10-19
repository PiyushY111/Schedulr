import { describe, expect, it } from 'vitest';

import { toSettingsRow } from '@scheduler/shared';
import type { EventSettings } from '@scheduler/shared';
import { DEFAULT_EVENT_SETTINGS } from '@scheduler/testing';

import { ValidationError } from '../../../lib/errors';
import type { EventSettingsRepository, SettingsContext } from '../event-settings.repository';
import { createEventSettingsService } from '../event-settings.service';

const OWNER = 'owner-id';
const EVENT = 'event-id';

function serviceAt(now: string, ownerTimeZone: string) {
  const repository: EventSettingsRepository = {
    find: () =>
      Promise.resolve({
        settings: toSettingsRow(DEFAULT_EVENT_SETTINGS),
        ownerTimeZone,
        durations: [30],
        kind: 'ONE_ON_ONE',
      }),
    replace: (_owner, _event, row) => Promise.resolve(row),
    scheduleExists: () => Promise.resolve(true),
  };
  return createEventSettingsService({ settings: repository, now: () => new Date(now) });
}

const endingOn = (end: string): EventSettings => ({
  ...DEFAULT_EVENT_SETTINGS,
  minNoticeMin: 0,
  window: { type: 'RANGE', start: '2026-01-01', end },
});

describe('RANGE end in the owner zone', () => {
  // 12:00 UTC on the 29th is already the 30th in Kiritimati (UTC+14).
  const NOW = '2026-09-29T12:00:00Z';

  it('rejects an end that is still today on the server but yesterday for the owner', async () => {
    const replacing = serviceAt(NOW, 'Pacific/Kiritimati').replace(
      OWNER,
      EVENT,
      endingOn('2026-09-29'),
    );

    await expect(replacing).rejects.toBeInstanceOf(ValidationError);
    await expect(replacing).rejects.toMatchObject({
      details: { body: { issues: [{ path: ['window', 'end'] }] } },
    });
  });

  it('accepts the same end for an owner on UTC', async () => {
    const saved = await serviceAt(NOW, 'UTC').replace(OWNER, EVENT, endingOn('2026-09-29'));

    expect(saved.window).toEqual({ type: 'RANGE', start: '2026-01-01', end: '2026-09-29' });
  });

  it('measures the notice against what is left of the range', async () => {
    // From today (the 29th) to the 30th: two days left, so 2 days notice is too long.
    const service = serviceAt(NOW, 'UTC');

    await expect(
      service.replace(OWNER, EVENT, { ...endingOn('2026-09-30'), minNoticeMin: 2 * 1440 }),
    ).rejects.toMatchObject({ details: { body: { issues: [{ path: ['minNoticeMin'] }] } } });
    await expect(
      service.replace(OWNER, EVENT, { ...endingOn('2026-09-30'), minNoticeMin: 2 * 1440 - 1 }),
    ).resolves.toMatchObject({ minNoticeMin: 2 * 1440 - 1 });
  });

  it('puts no limit on notice for an indefinite window', async () => {
    const input = {
      ...DEFAULT_EVENT_SETTINGS,
      window: { type: 'INDEFINITE' as const },
      minNoticeMin: 129_600,
    };

    await expect(serviceAt(NOW, 'UTC').replace(OWNER, EVENT, input)).resolves.toEqual(input);
  });
});

describe('group seats (Phase 12)', () => {
  const group: EventSettings = {
    ...DEFAULT_EVENT_SETTINGS,
    seats: { limit: 10, showAttendees: false },
  };

  function serviceWith(durations: number[], kind: SettingsContext['kind'] = 'ONE_ON_ONE') {
    const repository: EventSettingsRepository = {
      find: () =>
        Promise.resolve({
          settings: toSettingsRow(DEFAULT_EVENT_SETTINGS),
          ownerTimeZone: 'UTC',
          durations,
          kind,
        }),
      replace: (_owner, _event, row) => Promise.resolve(row),
      scheduleExists: () => Promise.resolve(true),
    };
    return createEventSettingsService({ settings: repository });
  }

  it('saves seats for an event with one duration', async () => {
    await expect(serviceWith([60]).replace(OWNER, EVENT, group)).resolves.toMatchObject({
      seats: { limit: 10, showAttendees: false },
    });
  });

  it('refuses seats while the event offers several durations', async () => {
    await expect(serviceWith([30, 60]).replace(OWNER, EVENT, group)).rejects.toMatchObject({
      details: { body: { issues: [{ path: ['seats'] }] } },
    });
  });

  it('refuses seats on an event with several hosts (Phase 13)', async () => {
    await expect(
      serviceWith([60], 'COLLECTIVE').replace(OWNER, EVENT, group),
    ).rejects.toMatchObject({ details: { body: { issues: [{ path: ['seats'] }] } } });
  });

  it('lets a multi-duration event stay one-on-one', async () => {
    await expect(
      serviceWith([30, 60]).replace(OWNER, EVENT, DEFAULT_EVENT_SETTINGS),
    ).resolves.toMatchObject({ seats: null });
  });
});
