import { describe, expect, it, vi } from 'vitest';

import { calendarSyncJobIds, calendarWriteJobIds } from '../calendar';
import { QueueName } from '../names';
import { JobPayloadError, parseJobPayload } from '../payloads';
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
