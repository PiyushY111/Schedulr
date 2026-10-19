import type { Job } from 'bullmq';
import { describe, expect, it, vi } from 'vitest';

import { verifyUnsubscribeToken } from '@scheduler/email-engine/unsubscribe';
import { DEFAULT_NOTIFICATION_CHANNELS } from '@scheduler/shared';

import type { EffectsView } from '../booking-effects/repository';
import { createRemindersProcessor } from '../reminders';

const NOW = Date.UTC(2026, 9, 6, 12);
const HOUR = 3_600_000;
const SECRET = 'u'.repeat(32);
const SETTINGS = { webUrl: 'https://app.test', senderName: 'Schedulr', unsubscribeSecret: SECRET };

const view = (overrides: Partial<EffectsView> = {}): EffectsView => ({
  id: '0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90',
  uid: 'uid-1',
  icsUid: 'uid-1',
  icsSequence: 0,
  version: 1,
  status: 'CONFIRMED',
  start: NOW - 2 * HOUR,
  end: NOW - HOUR,
  createdAt: NOW - 48 * HOUR,
  title: 'Intro',
  hostId: 'host-1',
  hostName: 'Asha Rao',
  hostEmail: 'asha@example.test',
  hostTimeZone: 'Asia/Kolkata',
  inviteeTimeZone: 'Europe/London',
  location: { location: null, inviteePhone: null },
  meetingUrl: null,
  cancelReason: null,
  cancelledBy: null,
  hostUsername: 'asha',
  hostTimeFormat: 'H24',
  ownerChannels: DEFAULT_NOTIFICATION_CHANNELS,
  eventSlug: 'intro',
  previous: null,
  departed: [],
  pending: [],
  approvalExpiresAt: null,
  seatLimit: null,
  seatsTaken: 0,
  showAttendees: false,
  attendees: [
    {
      id: 'att-2',
      name: 'Sam Lee',
      email: 'sam@example.test',
      isGuest: false,
      noShow: false,
      timeZone: null,
    },
  ],
  answers: [],
  rootBookingId: '0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90',
  hasDestination: false,
  calendarFailed: false,
  feedback: { mode: 'BUILTIN', url: null },
  coHosts: [],
  occurrenceIndex: null,
  series: null,
  eventTypeId: '22222222-2222-4222-8222-222222222222',
  waitlistEnabled: false,
  ...overrides,
});

function setup(current: EffectsView | null) {
  const sendEmail = vi.fn(() =>
    Promise.resolve({ messageId: 'm-1', status: 'QUEUED' as const, deduped: false }),
  );
  const markStatus = vi.fn(() => Promise.resolve(1));
  const createFeedbackToken = vi.fn(() => Promise.resolve('feedback-token'));
  const processor = createRemindersProcessor({
    repository: { load: vi.fn(() => Promise.resolve(current)), createFeedbackToken },
    sendEmail: sendEmail,
    store: { markStatus },
    scheduler: { recover: vi.fn() },
    clock: { now: () => NOW },
    settings: SETTINGS,
  });
  const job = (endUtcMs = current?.end ?? 0) =>
    ({
      id: `fu_${current?.id ?? 'x'}_${String(endUtcMs)}`,
      name: 'send-follow-up',
      data: { bookingId: current?.id ?? 'x', endUtcMs },
    }) as unknown as Job;
  const run = (j: Job) => processor(j, { logger: { info: vi.fn(), warn: vi.fn() } } as never);
  return { sendEmail, markStatus, createFeedbackToken, job, run };
}

describe('send-follow-up', () => {
  it('emails the invitee with a built-in feedback link, deduped by the job id; the row is DONE', async () => {
    const { sendEmail, markStatus, createFeedbackToken, job, run } = setup(view());
    const followUp = job();

    await run(followUp);

    expect(createFeedbackToken).toHaveBeenCalledWith(view().id, NOW + 30 * 24 * HOUR);
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        template: 'booking.follow-up',
        category: 'REMINDER',
        to: { email: 'sam@example.test', name: 'Sam Lee' },
        dedupeKey: followUp.id,
        bookingId: view().id,
        data: expect.objectContaining({
          feedbackUrl: 'https://app.test/f/feedback-token',
          rebookUrl: 'https://app.test/asha/intro',
          recipientTimeZone: 'Europe/London',
        }),
      }),
    );
    const [[input]] = sendEmail.mock.calls as unknown as [[{ unsubscribeToken: string }]];
    expect(verifyUnsubscribeToken(input.unsubscribeToken, SECRET)).toMatchObject({
      email: 'sam@example.test',
      scope: 'REMINDER',
    });
    expect(markStatus).toHaveBeenCalledWith([followUp.id], 'DONE', NOW);
  });

  it('uses the event’s external feedback form instead, without a token', async () => {
    const { sendEmail, createFeedbackToken, job, run } = setup(
      view({ feedback: { mode: 'EXTERNAL', url: 'https://forms.example.test/x' } }),
    );

    await run(job());

    expect(createFeedbackToken).not.toHaveBeenCalled();
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ feedbackUrl: 'https://forms.example.test/x' }),
      }),
    );
  });

  it('is stale when the booking was cancelled or moved', async () => {
    const cancelled = setup(view({ status: 'CANCELLED' }));
    expect(await cancelled.run(cancelled.job())).toEqual({ status: 'stale' });
    expect(cancelled.markStatus).toHaveBeenCalledWith([expect.any(String)], 'CANCELLED', NOW);

    const moved = setup(view());
    expect(await moved.run(moved.job(NOW - 5 * HOUR))).toEqual({ status: 'stale' });
    expect(moved.sendEmail).not.toHaveBeenCalled();
  });

  it('is skipped when every attendee was marked no-show', async () => {
    const { sendEmail, markStatus, job, run } = setup(
      view({
        attendees: [
          {
            id: 'att-3',
            name: 'Sam Lee',
            email: 'sam@example.test',
            isGuest: false,
            noShow: true,
            timeZone: null,
          },
          {
            id: 'att-4',
            name: 'Guest',
            email: 'g@example.test',
            isGuest: true,
            noShow: true,
            timeZone: null,
          },
        ],
      }),
    );

    expect(await run(job())).toEqual({ status: 'no-show' });
    expect(sendEmail).not.toHaveBeenCalled();
    expect(markStatus).toHaveBeenCalledWith([expect.any(String)], 'CANCELLED', NOW);
  });
});
