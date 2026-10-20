import { render } from '@react-email/render';
import { createElement } from 'react';
import type { FunctionComponent, ReactElement } from 'react';
import type { z } from 'zod';

import { TWO_FACTOR_SUBJECTS } from './components/two-factor-copy';
import { formatLocalDate } from './format';
import * as schemas from './schemas';
import { AccountCoHostInvite } from './templates/account-co-host-invite';
import { AccountEmailChange } from './templates/account-email-change';
import { AccountEmailChangedNotice } from './templates/account-email-changed-notice';
import { AccountHolidaysReview } from './templates/account-holidays-review';
import { AccountPasswordChanged } from './templates/account-password-changed';
import { AccountResetPassword } from './templates/account-reset-password';
import { AccountTwoFactorNotice } from './templates/account-two-factor-notice';
import { AccountVerifyEmail } from './templates/account-verify-email';
import { AlertDelivery } from './templates/alert-delivery';
import { BookingApprovalRequested } from './templates/booking-approval-requested';
import { BookingCancelled } from './templates/booking-cancelled';
import { BookingConfirmedInvitee } from './templates/booking-confirmed-invitee';
import { BookingConfirmedOwner } from './templates/booking-confirmed-owner';
import { BookingFollowUp } from './templates/booking-follow-up';
import { BookingHostChanged } from './templates/booking-host-changed';
import { BookingNeedsAttention } from './templates/booking-needs-attention';
import { BookingReminder } from './templates/booking-reminder';
import { BookingRequestDeclined } from './templates/booking-request-declined';
import { BookingRequestReceived } from './templates/booking-request-received';
import { BookingRescheduleRequested } from './templates/booking-reschedule-requested';
import { BookingRescheduled } from './templates/booking-rescheduled';
import { DigestAgenda } from './templates/digest-agenda';
import { DigestWeekly } from './templates/digest-weekly';
import { PollCancelled } from './templates/poll-cancelled';
import { PollFinalized } from './templates/poll-finalized';
import { PollInvite } from './templates/poll-invite';
import { PollOwnerClosed } from './templates/poll-owner-closed';
import { PollOwnerClosing } from './templates/poll-owner-closing';
import { PollReminder } from './templates/poll-reminder';
import { PollVoteReceipt } from './templates/poll-vote-receipt';
import { WaitlistExpired } from './templates/waitlist-expired';
import { WaitlistJoined } from './templates/waitlist-joined';
import { WaitlistOffer } from './templates/waitlist-offer';

/** Same values as the Prisma `EmailCategory` enum; templates do not depend on the database. */
export type EmailCategory = 'ACCOUNT' | 'TRANSACTIONAL' | 'REMINDER' | 'DIGEST' | 'TEST' | 'ALERT';

export interface RenderedBody {
  html: string;
  text: string;
}

export interface TemplateDefinition<S extends z.ZodType> {
  readonly schema: S;
  /** Null: the caller chooses (pre-rendered `raw` mail through the MailerPort adapter). */
  readonly category: EmailCategory | null;
  /** A plain string from validated data; renderTemplate strips CR/LF. */
  readonly subject: (data: z.output<S>) => string;
  readonly render: (data: z.output<S>) => Promise<RenderedBody>;
}

async function renderElement(element: ReactElement): Promise<RenderedBody> {
  const [html, text] = await Promise.all([render(element), render(element, { plainText: true })]);
  return { html, text };
}

/** A React Email template: HTML and plain text both come from the same element. */
function def<S extends z.ZodType<object>>(
  Component: FunctionComponent<z.output<S>>,
  schema: S,
  category: EmailCategory,
  subject: (data: z.output<S>) => string,
): TemplateDefinition<S> {
  return {
    schema,
    category,
    subject,
    render: (data) => renderElement(createElement(Component, data)),
  };
}

const withWhom = (data: {
  audience: 'invitee' | 'owner';
  hostName: string;
  inviteeName: string;
}) => (data.audience === 'invitee' ? data.hostName : data.inviteeName);

/** Phase 13 M5: ` (6 weekly meetings)` when the email is about a series' dates. */
const seriesNote = (data: {
  series?: { frequency: string; occurrences: unknown[] } | undefined;
}) => {
  if (data.series === undefined) return '';
  const count = data.series.occurrences.length;
  const how = data.series.frequency === 'WEEKLY' ? 'weekly' : 'biweekly';
  return ` (${String(count)} ${how} ${count === 1 ? 'meeting' : 'meetings'})`;
};

const meetingCount = (count: number, none: string) =>
  count === 0 ? none : count === 1 ? '1 meeting' : `${String(count)} meetings`;

export const registry = {
  'booking.confirmed.invitee': def(
    BookingConfirmedInvitee,
    schemas.bookingConfirmedInviteeSchema,
    'TRANSACTIONAL',
    (d) => `Confirmed: ${d.eventTitle} with ${d.hostName}${seriesNote(d)}`,
  ),
  'booking.confirmed.owner': def(
    BookingConfirmedOwner,
    schemas.bookingConfirmedOwnerSchema,
    'TRANSACTIONAL',
    (d) => `New booking: ${d.inviteeName} — ${d.eventTitle}${seriesNote(d)}`,
  ),
  'booking.rescheduled': def(
    BookingRescheduled,
    schemas.bookingRescheduledSchema,
    'TRANSACTIONAL',
    (d) => `${d.locationOnly ? 'Updated' : 'Rescheduled'}: ${d.eventTitle} with ${withWhom(d)}`,
  ),
  'booking.cancelled': def(
    BookingCancelled,
    schemas.bookingCancelledSchema,
    'TRANSACTIONAL',
    (d) => `Cancelled: ${d.eventTitle} with ${withWhom(d)}${seriesNote(d)}`,
  ),
  'booking.host-changed': def(
    BookingHostChanged,
    schemas.bookingHostChangedSchema,
    'TRANSACTIONAL',
    (d) => `Moved to ${d.hostName}: ${d.eventTitle} with ${d.inviteeName}`,
  ),
  'booking.needs-attention': def(
    BookingNeedsAttention,
    schemas.bookingNeedsAttentionSchema,
    'TRANSACTIONAL',
    (d) =>
      `${d.reason === 'moved' ? 'Moved' : 'Deleted'} in Google Calendar: ${d.eventTitle} with ${d.inviteeName}`,
  ),
  'booking.reminder': def(
    BookingReminder,
    schemas.bookingReminderSchema,
    'REMINDER',
    (d) => `Reminder: ${d.eventTitle} ${d.relative}`,
  ),
  'booking.follow-up': def(
    BookingFollowUp,
    schemas.bookingFollowUpSchema,
    'REMINDER',
    (d) => `How was ${d.eventTitle}?`,
  ),
  'booking.reschedule-requested': def(
    BookingRescheduleRequested,
    schemas.bookingRescheduleRequestedSchema,
    'TRANSACTIONAL',
    (d) => `${d.hostName} asked to reschedule ${d.eventTitle}`,
  ),
  'booking.request-received': def(
    BookingRequestReceived,
    schemas.bookingRequestReceivedSchema,
    'TRANSACTIONAL',
    (d) => `Request sent: ${d.eventTitle} with ${d.hostName}`,
  ),
  'booking.approval-requested': def(
    BookingApprovalRequested,
    schemas.bookingApprovalRequestedSchema,
    'TRANSACTIONAL',
    (d) => `Approve? ${d.inviteeName} — ${d.eventTitle}`,
  ),
  'booking.request-declined': def(
    BookingRequestDeclined,
    schemas.bookingRequestDeclinedSchema,
    'TRANSACTIONAL',
    (d) =>
      d.expired
        ? `Not confirmed in time: ${d.eventTitle} with ${d.hostName}`
        : `Declined: ${d.eventTitle} with ${d.hostName}`,
  ),
  'account.verify-email': def(
    AccountVerifyEmail,
    schemas.accountVerifyEmailSchema,
    'ACCOUNT',
    () => 'Verify your email',
  ),
  'account.reset-password': def(
    AccountResetPassword,
    schemas.accountResetPasswordSchema,
    'ACCOUNT',
    () => 'Reset your password',
  ),
  // The remaining Phase 2 `send-auth` kinds (phase-2/m04), one template each.
  'account.email-change': def(
    AccountEmailChange,
    schemas.accountEmailChangeSchema,
    'ACCOUNT',
    () => 'Confirm your new email',
  ),
  'account.password-changed': def(
    AccountPasswordChanged,
    schemas.accountPasswordChangedSchema,
    'ACCOUNT',
    () => 'Your password was changed',
  ),
  'account.co-host-invite': def(
    AccountCoHostInvite,
    schemas.accountCoHostInviteSchema,
    'ACCOUNT',
    (d) => `${d.inviterName} invited you to co-host on Schedulr`,
  ),
  'account.email-changed-notice': def(
    AccountEmailChangedNotice,
    schemas.accountEmailChangedNoticeSchema,
    'ACCOUNT',
    () => 'Your email was changed',
  ),
  'account.two-factor-notice': def(
    AccountTwoFactorNotice,
    schemas.accountTwoFactorNoticeSchema,
    'ACCOUNT',
    (d) => TWO_FACTOR_SUBJECTS[d.event],
  ),
  'waitlist.joined': def(
    WaitlistJoined,
    schemas.waitlistJoinedSchema,
    'TRANSACTIONAL',
    (d) => `You are on the waitlist: ${d.eventTitle} with ${d.hostName}`,
  ),
  'waitlist.offer': def(
    WaitlistOffer,
    schemas.waitlistOfferSchema,
    'TRANSACTIONAL',
    (d) => `A time opened up: ${d.eventTitle} with ${d.hostName}`,
  ),
  'waitlist.expired': def(
    WaitlistExpired,
    schemas.waitlistExpiredSchema,
    'TRANSACTIONAL',
    (d) => `Offer ended: ${d.eventTitle} with ${d.hostName}`,
  ),
  'poll.invite': def(
    PollInvite,
    schemas.pollInviteSchema,
    'TRANSACTIONAL',
    (d) => `${d.hostName} asks: which times work for “${d.pollTitle}”?`,
  ),
  'poll.vote-receipt': def(
    PollVoteReceipt,
    schemas.pollVoteReceiptSchema,
    'TRANSACTIONAL',
    (d) => `Your answers for “${d.pollTitle}” are saved`,
  ),
  'poll.cancelled': def(
    PollCancelled,
    schemas.pollCancelledSchema,
    'TRANSACTIONAL',
    (d) => `Poll cancelled: ${d.pollTitle}`,
  ),
  'poll.finalized': def(
    PollFinalized,
    schemas.pollFinalizedSchema,
    'TRANSACTIONAL',
    (d) => `Time chosen: ${d.pollTitle}`,
  ),
  'poll.reminder': def(
    PollReminder,
    schemas.pollReminderSchema,
    'TRANSACTIONAL',
    (d) => `Reminder: vote on “${d.pollTitle}”`,
  ),
  'poll.owner-closing': def(
    PollOwnerClosing,
    schemas.pollOwnerClosingSchema,
    'TRANSACTIONAL',
    (d) => `Voting on “${d.pollTitle}” closes tomorrow`,
  ),
  'poll.owner-closed': def(
    PollOwnerClosed,
    schemas.pollOwnerClosedSchema,
    'TRANSACTIONAL',
    (d) => `Voting closed: ${d.pollTitle}`,
  ),
  'account.holidays-review': def(
    AccountHolidaysReview,
    schemas.accountHolidaysReviewSchema,
    'ACCOUNT',
    (d) => `Review your ${String(d.year)} holidays`,
  ),
  'digest.agenda': def(
    DigestAgenda,
    schemas.digestAgendaSchema,
    'DIGEST',
    (d) =>
      `Your agenda for ${formatLocalDate(d.date, d.locale)}: ${meetingCount(d.meetings.length, 'no meetings')}`,
  ),
  'digest.weekly': def(
    DigestWeekly,
    schemas.digestWeeklySchema,
    'DIGEST',
    (d) =>
      `Your week: ${meetingCount(d.lastWeek.meetings, 'no meetings')} last week, ${d.nextWeek.length === 0 ? 'none' : String(d.nextWeek.length)} coming up`,
  ),
  'alert.delivery': def(
    AlertDelivery,
    schemas.alertDeliverySchema,
    'ALERT',
    (d) => `${d.severity === 'CRITICAL' ? 'Critical' : 'Warning'}: ${d.title}`,
  ),
  // Pre-rendered mail submitted through MailerPort.send() (M6 engine adapter): passed through.
  raw: {
    schema: schemas.rawSchema,
    category: null,
    subject: (d) => d.subject,
    render: ({ html, text }) => Promise.resolve({ html, text }),
  } satisfies TemplateDefinition<typeof schemas.rawSchema>,
} as const;

export type TemplateKey = keyof typeof registry;

/** What callers pass (defaults such as `timeFormat` may be left out). */
export type TemplateData<K extends TemplateKey> = z.input<(typeof registry)[K]['schema']>;

export const TEMPLATE_KEYS = Object.keys(registry) as readonly TemplateKey[];

export const isTemplateKey = (key: string): key is TemplateKey => Object.hasOwn(registry, key);
