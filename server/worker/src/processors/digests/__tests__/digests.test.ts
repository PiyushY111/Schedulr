import type { Job } from 'bullmq';
import type { Redis } from 'ioredis';
import { describe, expect, it, vi } from 'vitest';

import { fromIsoUtc, toIsoUtc } from '@scheduler/scheduling';
import type { Interval } from '@scheduler/scheduling';
import { DEFAULT_DIGEST_SETTINGS } from '@scheduler/shared';

import { fixedClock } from '../../../lib/clock';
import type { WorkerContext } from '../../../worker-factory';
import { createMaintenanceProcessor } from '../../maintenance';
import { createDigestJobs } from '../digests';
import type {
  DigestJobsDeps,
  DigestMeetingRow,
  DigestOwner,
  DigestRepository,
  DigestSchedulerStore,
} from '../digests';

const ASHA = '11111111-1111-4111-8111-111111111111';
const GONE = '22222222-2222-4222-8222-222222222222';
const WEB = 'https://scheduler.example.com';
/** 07:30 in Kolkata on Tue 6 Oct 2026 (the agenda's default time). */
const NOW = fromIsoUtc('2026-10-06T02:00:00Z');

const asha: DigestOwner = {
  id: ASHA,
  name: 'Asha Rao',
  email: 'asha@example.com',
  timeZone: 'Asia/Kolkata',
  timeFormat: 'H24',
  settings: DEFAULT_DIGEST_SETTINGS,
};

const row = (uid: string, startIso: string, minutes = 30): DigestMeetingRow => {
  const start = fromIsoUtc(startIso);
  return {
    uid,
    title: '30-minute intro',
    inviteeName: 'Sam Lee',
    start,
    end: start + minutes * 60_000,
    location: {
      location: { kind: 'google_meet' } as never,
      inviteePhone: null,
    },
    meetingUrl: 'https://meet.google.com/abc-defg-hij',
  };
};

const morning = row('bk-morning', '2026-10-06T03:30:00Z');

/** Bookings the fake repository holds; `meetings()` filters them by the range it is asked for. */
const bookings: DigestMeetingRow[] = [
  // 09:00 IST on the 6th, and 23:30 IST on the 6th (both today).
  morning,
  row('bk-late', '2026-10-06T18:00:00Z'),
  // 00:30 IST on the 7th (tomorrow) and 23:30 IST on the 5th (yesterday).
  row('bk-tomorrow', '2026-10-06T19:00:00Z'),
  row('bk-yesterday', '2026-10-05T18:00:00Z'),
];

function fakeSchedulers(initial: string[] = []): DigestSchedulerStore & { ids: Set<string> } {
  const ids = new Set(initial);
  return {
    ids,
    upsertJobScheduler: vi.fn((id: string) => {
      ids.add(id);
      return Promise.resolve(undefined as never);
    }),
    removeJobScheduler: vi.fn((id: string) => Promise.resolve(ids.delete(id))),
    getJobSchedulers: vi.fn(() => Promise.resolve([...ids].map((key) => ({ key })) as never)),
  };
}

function setup({
  owner = asha,
  rows = bookings,
  attention = { needsAttention: 0, emailIssues: 0 },
  owners = [asha],
  schedulers = fakeSchedulers(),
}: {
  owner?: DigestOwner | null;
  rows?: DigestMeetingRow[];
  attention?: { needsAttention: number; emailIssues: number };
  owners?: DigestOwner[];
  schedulers?: ReturnType<typeof fakeSchedulers>;
} = {}) {
  const ranges: Interval[] = [];
  const repository: DigestRepository = {
    owner: vi.fn(() => Promise.resolve(owner)),
    owners: vi.fn(() => Promise.resolve(owners)),
    meetings: vi.fn((_userId: string, range: Interval) => {
      ranges.push(range);
      return Promise.resolve(rows.filter((r) => r.start >= range.start && r.start < range.end));
    }),
    attention: vi.fn(() => Promise.resolve(attention)),
    weekStats: vi.fn(() =>
      Promise.resolve({
        meetings: 5,
        cancellations: 1,
        reschedules: 2,
        noShows: 1,
        meetingMinutes: 210,
      }),
    ),
  };
  const sendEmail = vi.fn(() =>
    Promise.resolve({ messageId: 'msg-1', status: 'QUEUED' as const, deduped: false }),
  );
  const logger = { info: vi.fn(), warn: vi.fn() };
  const deps: DigestJobsDeps = {
    repository,
    sendEmail: sendEmail,
    schedulers,
    clock: fixedClock(NOW),
    webUrl: WEB,
    logger,
  };
  return { jobs: createDigestJobs(deps), repository, sendEmail, ranges, schedulers, logger };
}

const sentInput = (sendEmail: ReturnType<typeof setup>['sendEmail']) =>
  (sendEmail.mock.calls[0] as unknown as [Record<string, unknown>])[0];

describe('daily agenda (Phase 10 M5)', () => {
  it('sends today’s meetings in the owner’s zone, deduped per owner and local date', async () => {
    const { jobs, sendEmail, ranges } = setup();

    await jobs.agenda(ASHA);

    expect(ranges[0]).toEqual({
      start: fromIsoUtc('2026-10-05T18:30:00Z'),
      end: fromIsoUtc('2026-10-06T18:30:00Z'),
    });
    expect(sentInput(sendEmail)).toMatchObject({
      template: 'digest.agenda',
      category: 'DIGEST',
      to: { email: 'asha@example.com', name: 'Asha Rao' },
      dedupeKey: `agenda:${ASHA}:2026-10-06`,
      data: {
        name: 'Asha Rao',
        date: '2026-10-06',
        recipientTimeZone: 'Asia/Kolkata',
        timeFormat: 'H24',
        bookingsUrl: `${WEB}/app/bookings`,
        preferencesUrl: `${WEB}/app/settings/notifications`,
        needsAttention: 0,
        emailIssues: 0,
      },
    });
  });

  it('includes a 23:30 local booking and leaves out 00:30 the next day', async () => {
    const { jobs, sendEmail } = setup();

    await jobs.agenda(ASHA);

    const data = sentInput(sendEmail).data as { meetings: { bookingUrl: string }[] };
    expect(data.meetings.map((m) => m.bookingUrl)).toEqual([
      `${WEB}/app/bookings?booking=bk-morning`,
      `${WEB}/app/bookings?booking=bk-late`,
    ]);
  });

  it('resolves each meeting for the owner: times as instants, the Join link', async () => {
    const { jobs, sendEmail } = setup({ rows: [morning] });

    await jobs.agenda(ASHA);

    const data = sentInput(sendEmail).data as { meetings: unknown[] };
    expect(data.meetings).toEqual([
      {
        eventTitle: '30-minute intro',
        inviteeName: 'Sam Lee',
        startUtc: toIsoUtc(fromIsoUtc('2026-10-06T03:30:00Z')),
        endUtc: toIsoUtc(fromIsoUtc('2026-10-06T04:00:00Z')),
        location: {
          text: 'https://meet.google.com/abc-defg-hij',
          url: 'https://meet.google.com/abc-defg-hij',
        },
        bookingUrl: `${WEB}/app/bookings?booking=bk-morning`,
      },
    ]);
  });

  it('skips an empty day when the owner asked to', async () => {
    const { jobs, sendEmail } = setup({ rows: [] });

    expect(await jobs.agenda(ASHA)).toEqual({ status: 'empty' });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('still sends an empty day when skipping is off, or when something needs a look', async () => {
    const keepEmpty = setup({
      rows: [],
      owner: { ...asha, settings: { ...DEFAULT_DIGEST_SETTINGS, agendaSkipEmpty: false } },
    });
    const flagged = setup({ rows: [], attention: { needsAttention: 1, emailIssues: 0 } });

    await keepEmpty.jobs.agenda(ASHA);
    await flagged.jobs.agenda(ASHA);

    expect(keepEmpty.sendEmail).toHaveBeenCalledTimes(1);
    expect(flagged.sendEmail).toHaveBeenCalledTimes(1);
  });

  it('a job that runs twice the same day asks for the same dedupe key (sent once)', async () => {
    const { jobs, sendEmail } = setup();

    await jobs.agenda(ASHA);
    await jobs.agenda(ASHA);

    const keys = sendEmail.mock.calls.map(
      (call) => (call as unknown as [{ dedupeKey: string }])[0].dedupeKey,
    );
    expect(keys).toEqual([`agenda:${ASHA}:2026-10-06`, `agenda:${ASHA}:2026-10-06`]);
  });

  it('sends nothing for an owner who turned the agenda off, or no longer exists', async () => {
    const off = setup({
      owner: { ...asha, settings: { ...DEFAULT_DIGEST_SETTINGS, agendaEnabled: false } },
    });
    const gone = setup({ owner: null });

    expect(await off.jobs.agenda(ASHA)).toEqual({ status: 'off' });
    expect(await gone.jobs.agenda(ASHA)).toEqual({ status: 'no-owner' });
    expect(off.sendEmail).not.toHaveBeenCalled();
    expect(gone.sendEmail).not.toHaveBeenCalled();
  });
});

describe('weekly summary (Phase 10 M5)', () => {
  it('sums up the 7 local days before today and lists the 7 ahead', async () => {
    const { jobs, repository, sendEmail, ranges } = setup();

    await jobs.weekly(ASHA);

    const lastWeek = {
      start: fromIsoUtc('2026-09-28T18:30:00Z'),
      end: fromIsoUtc('2026-10-05T18:30:00Z'),
    };
    expect(repository.weekStats).toHaveBeenCalledWith(ASHA, lastWeek, NOW);
    expect(ranges[0]).toEqual({
      start: fromIsoUtc('2026-10-05T18:30:00Z'),
      end: fromIsoUtc('2026-10-12T18:30:00Z'),
    });
    expect(sentInput(sendEmail)).toMatchObject({
      template: 'digest.weekly',
      category: 'DIGEST',
      dedupeKey: `weekly:${ASHA}:2026-10-06`,
      data: {
        weekStart: '2026-09-29',
        lastWeek: {
          meetings: 5,
          cancellations: 1,
          reschedules: 2,
          noShows: 1,
          meetingMinutes: 210,
        },
      },
    });
  });

  it('sends nothing when the summary is off', async () => {
    const { jobs, sendEmail } = setup({
      owner: { ...asha, settings: { ...DEFAULT_DIGEST_SETTINGS, weeklyEnabled: false } },
    });

    expect(await jobs.weekly(ASHA)).toEqual({ status: 'off' });
    expect(sendEmail).not.toHaveBeenCalled();
  });
});

describe('digest reconcile (Phase 10 M5)', () => {
  it('restores every owner’s schedulers after a Redis flush', async () => {
    const schedulers = fakeSchedulers();
    const { jobs } = setup({ schedulers });

    expect(await jobs.reconcile()).toEqual({ owners: 1, removed: 0 });
    expect([...schedulers.ids].sort()).toEqual([`agenda:${ASHA}`, `weekly:${ASHA}`]);
  });

  it('removes schedulers of owners who are gone or turned a digest off; leaves others alone', async () => {
    const schedulers = fakeSchedulers([
      `agenda:${GONE}`,
      `weekly:${ASHA}`,
      'maintenance:heartbeat',
    ]);
    const { jobs } = setup({
      schedulers,
      owners: [{ ...asha, settings: { ...DEFAULT_DIGEST_SETTINGS, weeklyEnabled: false } }],
    });

    expect(await jobs.reconcile()).toEqual({ owners: 1, removed: 1 });
    expect([...schedulers.ids].sort()).toEqual([`agenda:${ASHA}`, 'maintenance:heartbeat']);
  });
});

describe('maintenance processor routing', () => {
  it('hands digest jobs to the digest handlers', async () => {
    const digests = {
      agenda: vi.fn(() => Promise.resolve({ status: 'sent' })),
      weekly: vi.fn(() => Promise.resolve({ status: 'sent' })),
      reconcile: vi.fn(() => Promise.resolve({ owners: 0, removed: 0 })),
    };
    const processor = createMaintenanceProcessor({} as Redis, { digests });
    const context = { logger: { info: vi.fn(), warn: vi.fn() } } as unknown as WorkerContext;
    const job = (name: string, data: unknown) => ({ name, data }) as Job;

    await processor(job('digest-agenda', { userId: ASHA }), context);
    await processor(job('digest-weekly', { userId: ASHA }), context);
    await processor(job('digest-reconcile', {}), context);

    expect(digests.agenda).toHaveBeenCalledWith(ASHA);
    expect(digests.weekly).toHaveBeenCalledWith(ASHA);
    expect(digests.reconcile).toHaveBeenCalled();
  });
});
