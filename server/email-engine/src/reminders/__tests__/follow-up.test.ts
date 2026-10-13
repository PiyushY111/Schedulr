import { describe, expect, it, vi } from 'vitest';

import { followUpJobId, parseFollowUpJobId, planFollowUp } from '../plan-follow-up';
import type { ReminderBooking } from '../plan-reminders';
import { createReminderScheduler } from '../reminder-scheduler';
import type {
  NewScheduledReminder,
  ReminderQueue,
  ReminderStore,
  ScheduledReminder,
} from '../reminder-scheduler';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const NOW = Date.UTC(2026, 9, 4, 10);
const ID = '0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90';

const booking = (overrides: Partial<ReminderBooking> = {}): ReminderBooking => ({
  bookingId: ID,
  startUtc: NOW + 2 * HOUR,
  endUtc: NOW + 3 * HOUR,
  status: 'CONFIRMED',
  settings: { offsetsMin: [], invitee: false, owner: false },
  followUp: { enabled: true, offsetMin: 60 },
  ...overrides,
});

describe('planFollowUp', () => {
  it('plans one follow-up at the end plus the offset', () => {
    expect(planFollowUp(booking(), NOW)).toEqual({
      jobId: followUpJobId({ bookingId: ID, endUtc: NOW + 3 * HOUR }),
      runAt: NOW + 4 * HOUR,
    });
  });

  it('plans nothing when off, not confirmed, already due, or without settings', () => {
    expect(planFollowUp(booking({ followUp: { enabled: false, offsetMin: 60 } }), NOW)).toBeNull();
    expect(planFollowUp(booking({ status: 'CANCELLED' }), NOW)).toBeNull();
    expect(planFollowUp(booking({ endUtc: NOW - 2 * HOUR }), NOW)).toBeNull();
    expect(planFollowUp(booking({ followUp: undefined }), NOW)).toBeNull();
  });

  it('round-trips its job id (no ":" — BullMQ refuses it)', () => {
    const jobId = followUpJobId({ bookingId: ID, endUtc: 123 });

    expect(jobId).toBe(`fu_${ID}_123`);
    expect(parseFollowUpJobId(jobId)).toEqual({ bookingId: ID, endUtc: 123 });
    expect(parseFollowUpJobId(`rem_${ID}_invitee_60_1`)).toBeNull();
  });
});

/** In-memory store and queue, enough to watch the scheduler's decisions. */
function fakes(bookings: Record<string, ReminderBooking>) {
  const rows: (NewScheduledReminder & { id: string; status: string })[] = [];
  const jobs = new Map<string, { name: string; data: unknown; delayMs: number }>();
  const scheduled = (bookingId?: string): ScheduledReminder[] =>
    rows
      .filter(
        (row) =>
          row.status === 'SCHEDULED' && (bookingId === undefined || row.bookingId === bookingId),
      )
      .map(({ id, jobId, bookingId: owner, runAt }) => ({ id, jobId, bookingId: owner, runAt }));
  const store: ReminderStore = {
    loadBooking: vi.fn((bookingId: string) => Promise.resolve(bookings[bookingId] ?? null)),
    insertScheduled: vi.fn((next: readonly NewScheduledReminder[]) => {
      for (const row of next) {
        if (!rows.some((existing) => existing.jobId === row.jobId)) {
          rows.push({ ...row, id: String(rows.length + 1).padStart(3, '0'), status: 'SCHEDULED' });
        }
      }
      return Promise.resolve();
    }),
    markStatus: vi.fn((jobIds: readonly string[], status: string) => {
      let count = 0;
      for (const row of rows) {
        if (jobIds.includes(row.jobId) && row.status === 'SCHEDULED') {
          row.status = status;
          count += 1;
        }
      }
      return Promise.resolve(count);
    }),
    scheduledForBooking: vi.fn((bookingId: string) => Promise.resolve(scheduled(bookingId))),
    scheduledPage: vi.fn((afterId: string | null) =>
      Promise.resolve(scheduled().filter((row) => afterId === null || row.id > afterId)),
    ),
    upcomingBookings: vi.fn(() => Promise.resolve([])),
  };
  const queue: ReminderQueue = {
    add: vi.fn((jobId: string, data: unknown, delayMs: number) => {
      jobs.set(jobId, { name: 'send-reminder', data, delayMs });
      return Promise.resolve();
    }),
    addFollowUp: vi.fn((jobId: string, data: unknown, delayMs: number) => {
      jobs.set(jobId, { name: 'send-follow-up', data, delayMs });
      return Promise.resolve();
    }),
    remove: vi.fn((jobId: string) => {
      jobs.delete(jobId);
      return Promise.resolve();
    }),
    exists: vi.fn((jobId: string) => Promise.resolve(jobs.has(jobId))),
  };
  const scheduler = createReminderScheduler({
    store,
    queue,
    clock: { now: () => NOW },
    logger: { info: vi.fn(), error: vi.fn() },
  });
  return { rows, jobs, scheduler };
}

describe('reminder scheduler with follow-ups', () => {
  it('schedules the follow-up as a FOLLOW_UP row and a send-follow-up job', async () => {
    const { rows, jobs, scheduler } = fakes({ [ID]: booking() });

    await scheduler.schedule(ID);

    const jobId = followUpJobId({ bookingId: ID, endUtc: NOW + 3 * HOUR });
    expect(rows).toEqual([
      expect.objectContaining({ jobId, followUp: true, offsetMinutes: 60, runAt: NOW + 4 * HOUR }),
    ]);
    expect(jobs.get(jobId)).toEqual({
      name: 'send-follow-up',
      data: { bookingId: ID, endUtcMs: NOW + 3 * HOUR },
      delayMs: 4 * HOUR,
    });
  });

  it('moves it on reschedule and removes it on cancel', async () => {
    const moved = '1b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90';
    const { rows, jobs, scheduler } = fakes({
      [ID]: booking(),
      [moved]: booking({ bookingId: moved, startUtc: NOW + 24 * HOUR, endUtc: NOW + 25 * HOUR }),
    });
    await scheduler.schedule(ID);

    await scheduler.reschedule(ID, moved);

    expect([...jobs.keys()]).toEqual([
      followUpJobId({ bookingId: moved, endUtc: NOW + 25 * HOUR }),
    ]);
    expect(rows.map((row) => row.status)).toEqual(['CANCELLED', 'SCHEDULED']);

    await scheduler.cancel(moved);
    expect(jobs.size).toBe(0);
    expect(rows.map((row) => row.status)).toEqual(['CANCELLED', 'CANCELLED']);
  });

  it('recovers a follow-up Redis lost, and cancels one whose meeting moved', async () => {
    const { rows, jobs, scheduler } = fakes({ [ID]: booking() });
    await scheduler.schedule(ID);
    jobs.clear();

    expect(await scheduler.recover()).toMatchObject({ restored: 1 });
    expect(jobs.size).toBe(1);

    jobs.clear();
    const stale = fakes({ [ID]: booking({ endUtc: NOW + 5 * HOUR }) });
    const [first] = rows;
    if (first === undefined) throw new Error('no follow-up row');
    stale.rows.push({ ...first, status: 'SCHEDULED' });
    await stale.scheduler.recover();
    expect(stale.jobs.size).toBe(0);
    expect(stale.rows[0]?.status).toBe('CANCELLED');
  });
});
