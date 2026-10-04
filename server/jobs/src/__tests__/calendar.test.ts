import { describe, expect, it, vi } from 'vitest';

import { calendarSyncJobIds, calendarWriteJobIds, INCREMENTAL_COALESCE_MS } from '../calendar';
import { QueueName } from '../names';
import { JobPayloadError, parseJobPayload } from '../payloads';
import {
  enqueueFullResync,
  enqueueIncrementalSync,
  enqueueReconcileCalendar,
  enqueueWatchStart,
  enqueueWatchStop,
} from '../producers/calendar-sync';
import { enqueueCalendarCancel, enqueueCalendarUpsert } from '../producers/calendar-write';

const ID = '0b1c8a1e-3f7e-4c1a-9b7a-2a4f8f7b9c10';
const snapshot = {
  bookingId: ID,
  version: 2,
  userId: ID,
  event: {
    summary: 'Intro',
    description: '',
    start: 1_000,
    end: 2_000,
    timeZone: 'UTC',
    attendees: [{ email: 'sam@example.com' }],
    location: null,
    conference: 'google_meet' as const,
  },
};

describe('calendar job ids', () => {
  it('never contain ":" and dedupe per time bucket', () => {
    const minute = 60_000;
    const ids = [
      calendarSyncJobIds.syncCalendarList(ID, 5 * minute),
      calendarSyncJobIds.fullImport(ID, 'scheduled', 5 * minute),
      calendarSyncJobIds.fullImport(ID, 'manual', 5 * minute),
      calendarWriteJobIds.upsert(ID, 1),
      calendarWriteJobIds.cancel(ID, 1),
      calendarWriteJobIds.meet(ID, 1),
    ];

    expect(ids.every((id) => !id.includes(':'))).toBe(true);
    expect(calendarSyncJobIds.fullImport(ID, 'scheduled', 5 * minute)).toBe(
      calendarSyncJobIds.fullImport(ID, 'toggle', 9 * minute),
    );
    expect(calendarSyncJobIds.fullImport(ID, 'scheduled', 5 * minute)).not.toBe(
      calendarSyncJobIds.fullImport(ID, 'scheduled', 10 * minute),
    );
    expect(calendarSyncJobIds.fullImport(ID, 'manual', 5 * minute)).not.toBe(
      calendarSyncJobIds.fullImport(ID, 'manual', 6 * minute),
    );
  });
});

describe('calendar payloads', () => {
  it('accept valid jobs', () => {
    expect(
      parseJobPayload(QueueName.CALENDAR_SYNC, 'full-import', { calendarId: ID, reason: 'manual' }),
    ).toEqual({ calendarId: ID, reason: 'manual' });
    expect(parseJobPayload(QueueName.CALENDAR_WRITE, 'upsert-event', snapshot)).toEqual(snapshot);
  });

  it.each([
    [QueueName.CALENDAR_SYNC, 'sync-calendar-list', { connectionId: 'nope' }],
    [QueueName.CALENDAR_SYNC, 'full-import', { calendarId: ID, reason: 'whenever' }],
    [
      QueueName.CALENDAR_WRITE,
      'upsert-event',
      { ...snapshot, event: { ...snapshot.event, end: 500 } },
    ],
    [QueueName.CALENDAR_WRITE, 'cancel-event', { bookingId: ID, version: 0, userId: ID }],
  ] as const)('%s/%s rejects %j', (queue, name, data) => {
    expect(() => parseJobPayload(queue, name as never, data)).toThrow(JobPayloadError);
  });
});

describe('calendar-write producers', () => {
  it('enqueue with per-version job ids and the write retry policy', async () => {
    const add = vi.fn(() => Promise.resolve());
    const queue = { name: QueueName.CALENDAR_WRITE, add };

    await enqueueCalendarUpsert(queue, snapshot);
    await enqueueCalendarCancel(queue, { bookingId: ID, version: 3, userId: ID });

    expect(add).toHaveBeenNthCalledWith(
      1,
      'upsert-event',
      snapshot,
      expect.objectContaining({ jobId: `cw_${ID}_v2_upsert`, attempts: 8 }),
    );
    expect(add).toHaveBeenNthCalledWith(
      2,
      'cancel-event',
      { bookingId: ID, version: 3, userId: ID },
      expect.objectContaining({ jobId: `cw_${ID}_v3_cancel` }),
    );
  });
});

describe('calendar-sync producers', () => {
  it('enqueue with bucketed job ids and the provider backoff', async () => {
    const { enqueueCalendarListSync, enqueueFullImport } =
      await import('../producers/calendar-sync');
    const add = vi.fn(() => Promise.resolve());
    const queue = { name: QueueName.CALENDAR_SYNC, add };

    await enqueueCalendarListSync(queue, ID, 0);
    await enqueueFullImport(queue, ID, 'manual', 0);

    expect(add).toHaveBeenNthCalledWith(
      1,
      'sync-calendar-list',
      { connectionId: ID },
      expect.objectContaining({ jobId: `scl_${ID}_0`, backoff: { type: 'provider', delay: 1000 } }),
    );
    expect(add).toHaveBeenNthCalledWith(
      2,
      'full-import',
      { calendarId: ID, reason: 'manual' },
      expect.objectContaining({ jobId: `fi_${ID}_m_0` }),
    );
  });
});

describe('ensure-meet-link producer', () => {
  it('polls after a delay, once per booking version', async () => {
    const { enqueueEnsureMeetLink } = await import('../producers/calendar-write');
    const add = vi.fn(() => Promise.resolve());
    const payload = {
      bookingId: ID,
      version: 1,
      userId: ID,
      calendarExternalId: 'jane@example.com',
      externalEventId: 'sch1',
    };

    await enqueueEnsureMeetLink({ name: QueueName.CALENDAR_WRITE, add }, payload);

    expect(add).toHaveBeenCalledWith(
      'ensure-meet-link',
      payload,
      expect.objectContaining({ jobId: `cw_${ID}_v1_meet`, delay: 2000 }),
    );
  });
});

describe('Phase 9 push-sync jobs', () => {
  const syncQueue = () => ({
    name: QueueName.CALENDAR_SYNC,
    add: vi.fn((_name: string, _data: unknown, _opts?: unknown) => Promise.resolve(undefined)),
  });

  it('coalesces incremental syncs: delayed, deduplicated for the same window', async () => {
    const queue = syncQueue();

    await enqueueIncrementalSync(queue, ID);

    expect(queue.add).toHaveBeenCalledWith(
      'incremental',
      { calendarId: ID },
      expect.objectContaining({
        delay: INCREMENTAL_COALESCE_MS,
        deduplication: { id: `inc_${ID}`, ttl: INCREMENTAL_COALESCE_MS },
      }),
    );
  });

  it('keeps one pending watch job per calendar (start and stop share the id)', async () => {
    const queue = syncQueue();

    await enqueueWatchStart(queue, ID);
    await enqueueWatchStop(queue, ID);

    const ids = queue.add.mock.calls.map(
      ([, , opts]) => (opts as { deduplication: { id: string } }).deduplication.id,
    );
    expect(ids).toEqual([`watch_${ID}`, `watch_${ID}`]);
    expect(ids.every((id) => !id.includes(':'))).toBe(true);
  });

  it('validates payloads', () => {
    expect(() =>
      parseJobPayload(QueueName.CALENDAR_SYNC, 'watch-start', { calendarId: 'x' }),
    ).toThrow(JobPayloadError);
  });
});

describe('Phase 9 M2/M3 sync jobs', () => {
  const syncQueue = () => ({
    name: QueueName.CALENDAR_SYNC,
    add: vi.fn((_name: string, _data: unknown, _opts?: unknown) => Promise.resolve(undefined)),
  });
  const DAY = 86_400_000;

  it('keeps one pending full resync per calendar, with the provider retry policy', async () => {
    const queue = syncQueue();

    await enqueueFullResync(queue, ID);

    expect(queue.add).toHaveBeenCalledWith(
      'full-resync',
      { calendarId: ID },
      expect.objectContaining({
        attempts: 5,
        deduplication: { id: `resync_${ID}` },
      }),
    );
  });

  it('reconciles a calendar at most once per UTC day', async () => {
    const queue = syncQueue();
    const morning = Date.UTC(2026, 9, 4, 3, 30);

    await enqueueReconcileCalendar(queue, ID, morning);
    await enqueueReconcileCalendar(queue, ID, morning + 2 * 3_600_000);
    await enqueueReconcileCalendar(queue, ID, morning + DAY);

    const ids = queue.add.mock.calls.map(([, , opts]) => (opts as { jobId: string }).jobId);
    expect(ids[0]).toBe(ids[1]);
    expect(ids[2]).not.toBe(ids[0]);
    expect(ids.every((id) => !id.includes(':'))).toBe(true);
    expect(calendarSyncJobIds.reconcile(ID, morning)).toBe(ids[0]);
  });

  it('accepts the new job payloads and rejects malformed ones', () => {
    for (const name of ['renew-channels', 'safety-poll', 'reconcile'] as const) {
      expect(parseJobPayload(QueueName.CALENDAR_SYNC, name, {})).toEqual({});
    }
    expect(parseJobPayload(QueueName.CALENDAR_SYNC, 'full-resync', { calendarId: ID })).toEqual({
      calendarId: ID,
    });
    expect(() =>
      parseJobPayload(QueueName.CALENDAR_SYNC, 'reconcile-calendar', { calendarId: 'nope' }),
    ).toThrow(JobPayloadError);
  });
});
