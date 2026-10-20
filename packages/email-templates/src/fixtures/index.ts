import type { z } from 'zod';

import type * as schemas from '../schemas';

/**
 * One realistic data set per template: used by the tests (every registry key must have one) and
 * by the preview server (`pnpm --filter @scheduler/email-templates dev`).
 */
const meeting = {
  eventTitle: '30-minute intro',
  hostName: 'Asha Rao',
  inviteeName: 'Sam Lee',
  startUtc: '2026-10-06T04:30:00Z',
  endUtc: '2026-10-06T05:00:00Z',
  recipientTimeZone: 'Asia/Kolkata',
  location: { text: 'Google Meet', url: 'https://meet.google.com/abc-defg-hij' },
  description: 'A first chat about the project: goals, timeline and next steps.',
} as const;

const manageUrl = 'https://scheduler.example.com/manage/7Fq2kLm9Xp4Rt8Vw1Yz3Ab';
const bookingUrl = 'https://scheduler.example.com/bookings/0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90';
const owner = { audience: 'owner', bookingUrl, inviteeEmail: 'sam.lee@example.com' } as const;
const link = 'https://scheduler.example.com/verify-email?token=preview-token';

type Input<S extends z.ZodType> = z.input<S>;

export const fixtures = {
  'booking.confirmed.invitee': {
    ...meeting,
    manageUrl,
    icsUrl: 'https://api.scheduler.example.com/bookings/ics/preview-token',
  } satisfies Input<typeof schemas.bookingConfirmedInviteeSchema>,
  'booking.confirmed.owner': {
    ...meeting,
    recipientTimeZone: 'Europe/London',
    bookingUrl,
    inviteeEmail: 'sam.lee@example.com',
    answers: [
      { label: 'What should we talk about?', value: 'Pricing and the rollout plan.' },
      { label: 'Company size', value: '11–50' },
    ],
  } satisfies Input<typeof schemas.bookingConfirmedOwnerSchema>,
  'booking.rescheduled': {
    ...meeting,
    audience: 'invitee',
    manageUrl,
    previousStartUtc: '2026-10-05T04:30:00Z',
    previousEndUtc: '2026-10-05T05:00:00Z',
  } satisfies Input<typeof schemas.bookingRescheduledSchema>,
  'booking.follow-up': {
    ...meeting,
    feedbackUrl: 'https://scheduler.example.com/f/preview-token',
    rebookUrl: 'https://scheduler.example.com/asha/intro',
    unsubscribeUrl: 'https://scheduler.example.com/unsubscribe/preview-token',
  } satisfies Input<typeof schemas.bookingFollowUpSchema>,
  'booking.reschedule-requested': {
    ...meeting,
    rescheduleUrl: 'https://scheduler.example.com/asha/intro?rescheduleRequest=preview-token',
    ownerMessage: 'Something came up on my side, sorry! Could you pick another time?',
  } satisfies Input<typeof schemas.bookingRescheduleRequestedSchema>,
  'booking.request-received': {
    ...meeting,
    manageUrl,
    expiresAt: '2026-10-05T04:30:00Z',
  } satisfies Input<typeof schemas.bookingRequestReceivedSchema>,
  'booking.approval-requested': {
    ...meeting,
    recipientTimeZone: 'Europe/London',
    inviteeEmail: 'sam.lee@example.com',
    approveUrl: 'https://scheduler.example.com/a/approve-preview-token',
    declineUrl: 'https://scheduler.example.com/a/decline-preview-token',
    bookingUrl,
    expiresAt: '2026-10-05T04:30:00Z',
    answers: [{ label: 'What should we talk about?', value: 'Pricing and the rollout plan.' }],
  } satisfies Input<typeof schemas.bookingApprovalRequestedSchema>,
  'booking.request-declined': {
    ...meeting,
    expired: false,
    ownerMessage: 'That week is full for me; could you try the week after?',
    rebookUrl: 'https://scheduler.example.com/asha/intro',
  } satisfies Input<typeof schemas.bookingRequestDeclinedSchema>,
  'booking.needs-attention': {
    ...meeting,
    recipientTimeZone: 'Asia/Kolkata',
    bookingUrl,
    reason: 'moved',
    googleStartUtc: '2026-10-06T06:30:00Z',
    googleEndUtc: '2026-10-06T07:00:00Z',
  } satisfies Input<typeof schemas.bookingNeedsAttentionSchema>,
  'booking.cancelled': {
    ...meeting,
    audience: 'invitee',
    cancelledBy: 'owner',
    cancelReason: 'Something came up — sorry! Please pick another time.',
    rebookUrl: 'https://scheduler.example.com/asha/intro',
  } satisfies Input<typeof schemas.bookingCancelledSchema>,
  'booking.host-changed': {
    ...meeting,
    audience: 'owner',
    bookingUrl: 'https://scheduler.example.com/app/bookings?booking=preview',
    inviteeEmail: 'sam@example.com',
    previousHostName: 'Kim Lee',
  } satisfies Input<typeof schemas.bookingHostChangedSchema>,
  'booking.reminder': {
    ...meeting,
    ...owner,
    recipientTimeZone: 'Europe/London',
    relative: 'in 1 hour',
    unsubscribeUrl: 'https://api.scheduler.example.com/email/unsubscribe/preview-token',
  } satisfies Input<typeof schemas.bookingReminderSchema>,
  'account.verify-email': {
    name: 'Asha Rao',
    link,
    expiresInMinutes: 1440,
  } satisfies Input<typeof schemas.accountVerifyEmailSchema>,
  'account.reset-password': {
    name: 'Asha Rao',
    link: 'https://scheduler.example.com/reset-password?token=preview-token',
    expiresInMinutes: 60,
  } satisfies Input<typeof schemas.accountResetPasswordSchema>,
  'account.email-change': {
    name: 'Asha Rao',
    link: 'https://scheduler.example.com/confirm-email?token=preview-token',
    expiresInMinutes: 1440,
    newEmail: 'asha@new.example.com',
  } satisfies Input<typeof schemas.accountEmailChangeSchema>,
  'account.password-changed': { name: 'Asha Rao' } satisfies Input<
    typeof schemas.accountPasswordChangedSchema
  >,
  'account.co-host-invite': {
    name: 'Sam Lee',
    inviterName: 'Asha Rao',
    link: 'https://scheduler.example.com/auth/invite/preview-token',
    expiresInMinutes: 10_080,
  } satisfies Input<typeof schemas.accountCoHostInviteSchema>,
  'account.email-changed-notice': {
    name: 'Asha Rao',
    newEmail: 'asha@new.example.com',
  } satisfies Input<typeof schemas.accountEmailChangedNoticeSchema>,
  'account.two-factor-notice': {
    name: 'Asha Rao',
    event: 'recovery-code-used',
    recoveryCodesLeft: 9,
  } satisfies Input<typeof schemas.accountTwoFactorNoticeSchema>,
  'waitlist.joined': {
    name: 'Sam Lee',
    eventTitle: 'Intro call',
    hostName: 'Asha Rao',
    recipientTimeZone: 'Asia/Kolkata',
    target: { type: 'SLOT', startUtc: '2026-10-06T04:30:00Z', endUtc: '2026-10-06T05:00:00Z' },
    position: 3,
    leaveUrl: 'https://scheduler.example.com/waitlist/leave/Lv8kPq2Rt5Wx9Yz3Ab7Cd1Ef',
  } satisfies Input<typeof schemas.waitlistJoinedSchema>,
  'waitlist.offer': {
    name: 'Sam Lee',
    eventTitle: 'Intro call',
    hostName: 'Asha Rao',
    recipientTimeZone: 'Asia/Kolkata',
    startUtc: '2026-10-06T04:30:00Z',
    endUtc: '2026-10-06T05:00:00Z',
    expiresAt: '2026-10-05T12:30:00Z',
    claimUrl: 'https://scheduler.example.com/w/Cl4mPq2Rt5Wx9Yz3Ab7Cd1Ef',
  } satisfies Input<typeof schemas.waitlistOfferSchema>,
  'waitlist.expired': {
    name: 'Sam Lee',
    eventTitle: 'Intro call',
    hostName: 'Asha Rao',
    recipientTimeZone: 'Asia/Kolkata',
    startUtc: '2026-10-06T04:30:00Z',
    endUtc: '2026-10-06T05:00:00Z',
    rebookUrl: 'https://scheduler.example.com/asha/intro',
  } satisfies Input<typeof schemas.waitlistExpiredSchema>,
  'poll.invite': {
    name: 'Sam Lee',
    pollTitle: 'Quarterly planning',
    hostName: 'Asha Rao',
    deadline: '2026-10-20T12:30:00Z',
    timeZone: 'Asia/Kolkata',
    link: 'https://scheduler.example.com/p/9Hk2mLq7Xp4Rt8Vw1Yz3Ab/v/4Tg8Lp2Qw7Ez9Rk1Mn5Xc',
  } satisfies Input<typeof schemas.pollInviteSchema>,
  'poll.vote-receipt': {
    name: 'Sam Lee',
    pollTitle: 'Quarterly planning',
    hostName: 'Asha Rao',
    deadline: '2026-10-20T12:30:00Z',
    timeZone: 'Asia/Kolkata',
    link: 'https://scheduler.example.com/p/9Hk2mLq7Xp4Rt8Vw1Yz3Ab/v/4Tg8Lp2Qw7Ez9Rk1Mn5Xc',
  } satisfies Input<typeof schemas.pollVoteReceiptSchema>,
  'poll.cancelled': {
    name: 'Sam Lee',
    pollTitle: 'Quarterly planning',
    hostName: 'Asha Rao',
    deadline: '2026-10-20T12:30:00Z',
    timeZone: 'Asia/Kolkata',
  } satisfies Input<typeof schemas.pollCancelledSchema>,
  'poll.finalized': {
    name: 'Sam Lee',
    pollTitle: 'Quarterly planning',
    hostName: 'Asha Rao',
    deadline: '2026-10-20T12:30:00Z',
    timeZone: 'Asia/Kolkata',
    startUtc: '2026-10-22T04:30:00Z',
    endUtc: '2026-10-22T05:30:00Z',
  } satisfies Input<typeof schemas.pollFinalizedSchema>,
  'poll.reminder': {
    name: 'Sam Lee',
    pollTitle: 'Quarterly planning',
    hostName: 'Asha Rao',
    deadline: '2026-10-20T12:30:00Z',
    timeZone: 'Asia/Kolkata',
    link: 'https://scheduler.example.com/p/9Hk2mLq7Xp4Rt8Vw1Yz3Ab/v/4Tg8Lp2Qw7Ez9Rk1Mn5Xc',
  } satisfies Input<typeof schemas.pollReminderSchema>,
  'poll.owner-closing': {
    name: 'Asha Rao',
    pollTitle: 'Quarterly planning',
    hostName: 'Asha Rao',
    deadline: '2026-10-20T12:30:00Z',
    timeZone: 'Asia/Kolkata',
    summary: '4 of 6 people voted; Thu, 22 Oct, 10:00 leads with 3 yes and 1 if needed.',
    link: 'https://scheduler.example.com/app/polls/0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90',
  } satisfies Input<typeof schemas.pollOwnerClosingSchema>,
  'poll.owner-closed': {
    name: 'Asha Rao',
    pollTitle: 'Quarterly planning',
    hostName: 'Asha Rao',
    deadline: '2026-10-20T12:30:00Z',
    timeZone: 'Asia/Kolkata',
    summary: '5 of 6 people voted; Thu, 22 Oct, 10:00 leads with 4 yes and 1 if needed.',
    link: 'https://scheduler.example.com/app/polls/0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90',
  } satisfies Input<typeof schemas.pollOwnerClosedSchema>,
  'account.holidays-review': {
    name: 'Asha Rao',
    countryName: 'India',
    year: 2027,
    imported: 14,
    reviewUrl: 'https://scheduler.example.com/app/availability?holidays=IN&year=2027',
  } satisfies Input<typeof schemas.accountHolidaysReviewSchema>,
  'digest.agenda': {
    name: 'Asha Rao',
    date: '2026-10-06',
    recipientTimeZone: 'Asia/Kolkata',
    meetings: [
      {
        eventTitle: meeting.eventTitle,
        inviteeName: meeting.inviteeName,
        startUtc: meeting.startUtc,
        endUtc: meeting.endUtc,
        location: meeting.location,
        bookingUrl,
      },
      {
        eventTitle: 'Design review',
        inviteeName: 'Priya Nair',
        startUtc: '2026-10-06T09:30:00Z',
        endUtc: '2026-10-06T10:30:00Z',
        location: { text: 'Phone: +91 98765 43210', url: null },
        bookingUrl,
      },
    ],
    needsAttention: 1,
    emailIssues: 1,
    bookingsUrl: 'https://scheduler.example.com/app/bookings',
    preferencesUrl: 'https://scheduler.example.com/app/settings/notifications',
  } satisfies Input<typeof schemas.digestAgendaSchema>,
  'digest.weekly': {
    name: 'Asha Rao',
    weekStart: '2026-10-05',
    recipientTimeZone: 'Asia/Kolkata',
    lastWeek: { meetings: 5, cancellations: 1, reschedules: 2, noShows: 1, meetingMinutes: 210 },
    nextWeek: [
      {
        eventTitle: 'Design review',
        inviteeName: 'Priya Nair',
        startUtc: '2026-10-12T04:30:00Z',
        endUtc: '2026-10-12T05:30:00Z',
        location: { text: 'Google Meet', url: 'https://meet.google.com/abc-defg-hij' },
        bookingUrl,
      },
      {
        eventTitle: meeting.eventTitle,
        inviteeName: meeting.inviteeName,
        startUtc: '2026-10-14T09:00:00Z',
        endUtc: '2026-10-14T09:30:00Z',
        location: null,
        bookingUrl,
      },
    ],
    bookingsUrl: 'https://scheduler.example.com/app/bookings',
    preferencesUrl: 'https://scheduler.example.com/app/settings/notifications',
  } satisfies Input<typeof schemas.digestWeeklySchema>,
  'alert.delivery': {
    title: 'Bounce rate is high',
    summary: '3 of 40 emails (7.5%) hard-bounced in the last 24 hours.',
    severity: 'CRITICAL',
    overviewUrl: 'https://scheduler.example.com/app/email',
    runbookUrl: 'https://scheduler.example.com/docs/runbooks/alerts#bounce-rate',
  } satisfies Input<typeof schemas.alertDeliverySchema>,
  raw: {
    subject: 'A pre-rendered message',
    html: '<p>Rendered elsewhere and passed through unchanged.</p>',
    text: 'Rendered elsewhere and passed through unchanged.',
  } satisfies Input<typeof schemas.rawSchema>,
};
