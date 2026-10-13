import { defaultRepeatStrategy } from 'bullmq';
import type { RepeatOptions } from 'bullmq';
import { describe, expect, it, vi } from 'vitest';

import {
  digestSchedulerIds,
  digestSchedules,
  isDigestSchedulerId,
  syncDigestSchedulers,
  userIdOfDigestScheduler,
} from '../digests';
import type { DigestScheduleInput, DigestSchedulerQueue } from '../digests';
import { QueueName } from '../names';
import { parseJobPayload } from '../payloads';

const USER = '11111111-1111-4111-8111-111111111111';

const settings = (overrides: Partial<DigestScheduleInput> = {}): DigestScheduleInput => ({
  timeZone: 'Asia/Kolkata',
  agendaEnabled: true,
  agendaLocalTime: '07:30',
  weeklyEnabled: true,
  weeklyWeekday: 1,
  weeklyLocalTime: '08:00',
  ...overrides,
});

/** A queue that keeps its schedulers in memory, like BullMQ's (one per id). */
function fakeQueue() {
  const schedulers = new Map<string, { repeat: RepeatOptions; name: string; data: unknown }>();
  const queue: DigestSchedulerQueue = {
    upsertJobScheduler: vi.fn((id: string, repeat: RepeatOptions, template) => {
      schedulers.set(id, { repeat, name: template?.name ?? '', data: template?.data });
      return Promise.resolve(undefined as never);
    }),
    removeJobScheduler: vi.fn((id: string) => Promise.resolve(schedulers.delete(id))),
  };
  return { queue, schedulers };
}

/** When BullMQ's own cron strategy runs a scheduler next, after `fromIso`. */
const nextRun = (repeat: { pattern: string; tz: string }, fromIso: string) =>
  new Date(defaultRepeatStrategy(Date.parse(fromIso), repeat) ?? Number.NaN).toISOString();

describe('digest jobs (Phase 10 M5)', () => {
  it('names one owner per job on the maintenance queue', () => {
    for (const name of ['digest-agenda', 'digest-weekly'] as const) {
      expect(parseJobPayload(QueueName.MAINTENANCE, name, { userId: USER })).toEqual({
        userId: USER,
      });
      expect(() => parseJobPayload(QueueName.MAINTENANCE, name, {})).toThrow();
    }
    expect(parseJobPayload(QueueName.MAINTENANCE, 'digest-reconcile', {})).toEqual({});
  });

  it('builds a cron in the owner’s zone; ISO Sunday (7) is cron weekday 0', () => {
    expect(digestSchedules(settings({ weeklyWeekday: 7, weeklyLocalTime: '18:45' }))).toEqual({
      agenda: { pattern: '30 7 * * *', tz: 'Asia/Kolkata' },
      weekly: { pattern: '45 18 * * 0', tz: 'Asia/Kolkata' },
    });
    expect(digestSchedules(settings({ weeklyWeekday: 3 })).weekly?.pattern).toBe('0 8 * * 3');
  });

  it('has no schedule for a digest that is turned off', () => {
    expect(digestSchedules(settings({ agendaEnabled: false, weeklyEnabled: false }))).toEqual({
      agenda: null,
      weekly: null,
    });
  });

  it('uses stable scheduler ids per owner and reads the owner back', () => {
    const ids = digestSchedulerIds(USER);

    expect(ids).toEqual({ agenda: `agenda:${USER}`, weekly: `weekly:${USER}` });
    expect(isDigestSchedulerId(ids.agenda)).toBe(true);
    expect(isDigestSchedulerId('maintenance:heartbeat')).toBe(false);
    expect(userIdOfDigestScheduler(ids.weekly)).toBe(USER);
  });

  it('sync creates both schedulers, and calling it twice still leaves one each', async () => {
    const { queue, schedulers } = fakeQueue();

    await syncDigestSchedulers(queue, USER, settings());
    await syncDigestSchedulers(queue, USER, settings());

    expect([...schedulers.keys()].sort()).toEqual([`agenda:${USER}`, `weekly:${USER}`]);
    expect(schedulers.get(`agenda:${USER}`)).toEqual({
      repeat: { pattern: '30 7 * * *', tz: 'Asia/Kolkata' },
      name: 'digest-agenda',
      data: { userId: USER },
    });
    expect(schedulers.get(`weekly:${USER}`)?.name).toBe('digest-weekly');
  });

  it('sync updates a changed time and removes a digest turned off', async () => {
    const { queue, schedulers } = fakeQueue();
    await syncDigestSchedulers(queue, USER, settings());

    await syncDigestSchedulers(
      queue,
      USER,
      settings({ agendaLocalTime: '09:15', weeklyEnabled: false }),
    );

    expect(schedulers.get(`agenda:${USER}`)?.repeat).toEqual({
      pattern: '15 9 * * *',
      tz: 'Asia/Kolkata',
    });
    expect(schedulers.has(`weekly:${USER}`)).toBe(false);
  });

  describe('agenda fires at 07:30 local, DST transition days included', () => {
    const cases: [zone: string, from: string, expected: string[]][] = [
      // No DST: always 02:00 UTC.
      ['Asia/Kolkata', '2026-03-28T00:00:00Z', ['2026-03-28T02:00:00.000Z']],
      // Spring forward 8 Mar 2026, fall back 1 Nov 2026.
      [
        'America/New_York',
        '2026-03-07T13:00:00Z',
        ['2026-03-08T11:30:00.000Z', '2026-03-09T11:30:00.000Z'],
      ],
      [
        'America/New_York',
        '2026-10-31T12:00:00Z',
        ['2026-11-01T12:30:00.000Z', '2026-11-02T12:30:00.000Z'],
      ],
      // BST from 29 Mar 2026, GMT again from 25 Oct 2026.
      ['Europe/London', '2026-03-28T08:00:00Z', ['2026-03-29T06:30:00.000Z']],
      ['Europe/London', '2026-10-24T07:00:00Z', ['2026-10-25T07:30:00.000Z']],
      // AEDT ends 5 Apr 2026, starts again 4 Oct 2026.
      ['Australia/Sydney', '2026-04-04T00:00:00Z', ['2026-04-04T21:30:00.000Z']],
      ['Australia/Sydney', '2026-10-03T00:00:00Z', ['2026-10-03T20:30:00.000Z']],
    ];

    it.each(cases)('%s from %s', (zone, from, expected) => {
      const agenda = digestSchedules(settings({ timeZone: zone })).agenda;
      if (agenda === null) throw new Error('agenda is on');

      const runs: string[] = [];
      let after = from;
      for (const _ of expected) {
        after = nextRun(agenda, after);
        runs.push(after);
      }

      expect(runs).toEqual(expected);
    });
  });

  it('a time inside the spring-forward gap runs once, shifted to just after it', () => {
    // 02:30 does not exist in New York on 8 Mar 2026: BullMQ's cron runs at 03:30 EDT instead.
    const agenda = digestSchedules(
      settings({ timeZone: 'America/New_York', agendaLocalTime: '02:30' }),
    ).agenda;
    if (agenda === null) throw new Error('agenda is on');

    expect(nextRun(agenda, '2026-03-07T12:00:00Z')).toBe('2026-03-08T07:30:00.000Z');
    expect(nextRun(agenda, '2026-03-08T07:30:00Z')).toBe('2026-03-09T06:30:00.000Z');
  });

  it('a zone change (07:30 New York → 07:30 London) moves the next run', async () => {
    const { queue, schedulers } = fakeQueue();
    await syncDigestSchedulers(queue, USER, settings({ timeZone: 'America/New_York' }));
    const before = schedulers.get(`agenda:${USER}`)?.repeat as { pattern: string; tz: string };

    await syncDigestSchedulers(queue, USER, settings({ timeZone: 'Europe/London' }));
    const after = schedulers.get(`agenda:${USER}`)?.repeat as { pattern: string; tz: string };

    expect(nextRun(before, '2026-10-13T00:00:00Z')).toBe('2026-10-13T11:30:00.000Z');
    expect(nextRun(after, '2026-10-13T00:00:00Z')).toBe('2026-10-13T06:30:00.000Z');
  });
});
