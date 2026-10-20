import { z } from 'zod';

import { fromIsoUtc, isValidZone } from '@scheduler/scheduling/time';

/** Plain http is for local development only; anything a real inbox sees is https. */
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

const isSafeLink = (value: string) => {
  // Zod runs refinements even after z.url() failed: unparsable input is simply not safe.
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === 'https:' || (url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname));
};

/** A link the recipient clicks (manage, booking, verify, unsubscribe). */
export const linkSchema = z.url().refine(isSafeLink, 'Must be an https URL');

/** Remote images (the host avatar) are always absolute https. */
export const imageUrlSchema = z.url({ protocol: /^https$/ });

export const instantSchema = z.iso.datetime();

export const zoneSchema = z.string().refine(isValidZone, 'Must be an IANA time zone');

export const nameSchema = z.string().trim().min(1).max(100);

/** Already resolved for the reader (Phase 5 `resolveLocation`); `url` makes it a Join link. */
export const locationSchema = z
  .strictObject({ text: z.string().min(1).max(500), url: linkSchema.nullable() })
  .nullable();

const meetingFields = {
  eventTitle: z.string().trim().min(1).max(200),
  hostName: nameSchema,
  inviteeName: nameSchema,
  startUtc: instantSchema,
  endUtc: instantSchema,
  recipientTimeZone: zoneSchema,
  timeFormat: z.enum(['H12', 'H24']).default('H24'),
  locale: z.string().min(2).max(35).default('en-GB'),
  location: locationSchema.default(null),
  /** A Meet link was expected but is not ready: "the link will follow". */
  linkPending: z.boolean().default(false),
  description: z.string().max(5000).optional(),
  hostAvatarUrl: imageUrlSchema.optional(),
  icsUrl: linkSchema.optional(),
  /**
   * Phase 13 M5: the email is about these dates of a recurring series (a booked series, or the
   * dates an "all future" cancellation took away); the card lists them.
   */
  series: z
    .strictObject({
      frequency: z.enum(['WEEKLY', 'BIWEEKLY']),
      occurrences: z
        .array(z.strictObject({ startUtc: instantSchema, endUtc: instantSchema }))
        .min(1)
        .max(24),
    })
    .optional(),
};

/** RFC 3339 instant → epoch ms, or NaN (the field's own schema reports the format error). */
const instantOrNaN = (value: unknown) => {
  if (typeof value !== 'string') return Number.NaN;
  try {
    return fromIsoUtc(value);
  } catch {
    return Number.NaN;
  }
};

const endsAfterStart = ({ startUtc, endUtc }: Readonly<Record<string, unknown>>) =>
  instantOrNaN(endUtc) > instantOrNaN(startUtc);

const meeting = <T extends z.ZodRawShape>(extra: T) =>
  z
    .strictObject({ ...meetingFields, ...extra })
    .refine(endsAfterStart, { message: 'endUtc must be after startUtc', path: ['endUtc'] });

/** The fields every booking email shares (MeetingCard renders them). */
export type MeetingData = z.output<z.ZodObject<typeof meetingFields>>;

const answerSchema = z.strictObject({
  label: z.string().min(1).max(200),
  value: z.string().max(5000),
});

/** Guests get the invitee's emails without a manage link (Phase 6 D7). */
const inviteeFields = { audience: z.literal('invitee'), manageUrl: linkSchema.optional() };
const ownerFields = {
  audience: z.literal('owner'),
  bookingUrl: linkSchema,
  inviteeEmail: z.email(),
};

/** `answers`: Phase 10 custom templates (`booking.answers.*`); the built-in email does not show them. */
export const bookingConfirmedInviteeSchema = meeting({
  manageUrl: linkSchema.optional(),
  answers: z.array(answerSchema).max(50).default([]),
});

export const bookingConfirmedOwnerSchema = meeting({
  bookingUrl: linkSchema,
  inviteeEmail: z.email(),
  answers: z.array(answerSchema).max(50).default([]),
});

const previousTime = {
  previousStartUtc: instantSchema,
  previousEndUtc: instantSchema,
  /** Phase 10 M3: only the place changed ("details updated"); the time is the same. */
  locationOnly: z.boolean().default(false),
};

export const bookingRescheduledSchema = z.discriminatedUnion('audience', [
  meeting({ ...inviteeFields, ...previousTime }),
  meeting({ ...ownerFields, ...previousTime }),
]);

const cancelFields = {
  cancelReason: z.string().max(1000).optional(),
  cancelledBy: z.enum(['owner', 'invitee']),
};

export const bookingCancelledSchema = z.discriminatedUnion('audience', [
  meeting({ audience: z.literal('invitee'), rebookUrl: linkSchema.optional(), ...cancelFields }),
  meeting({ ...ownerFields, ...cancelFields }),
]);

/**
 * Phase 13 M3: to the host a round-robin booking was taken from. `hostName` is the new host;
 * `previousHostName` is the reader.
 */
export const bookingHostChangedSchema = meeting({
  ...ownerFields,
  previousHostName: nameSchema,
});

const reminderFields = {
  /** `in 1 hour` (see describeLeadTime). */
  relative: z.string().min(1).max(40),
  /** Filled by the engine (M3/M6): one-click List-Unsubscribe for reminders. */
  unsubscribeUrl: linkSchema,
};

export const bookingReminderSchema = z.discriminatedUnion('audience', [
  meeting({ ...inviteeFields, ...reminderFields }),
  meeting({ ...ownerFields, ...reminderFields }),
]);

/** Phase 10 M3: after the meeting, to the invitee. Optional mail: it carries an unsubscribe link. */
export const bookingFollowUpSchema = meeting({
  feedbackUrl: linkSchema.optional(),
  rebookUrl: linkSchema.optional(),
  unsubscribeUrl: linkSchema,
});

/** Phase 10 M3 (D2): the owner cancelled and asked the invitee to pick a new time. */
export const bookingRescheduleRequestedSchema = meeting({
  rescheduleUrl: linkSchema,
  ownerMessage: z.string().trim().max(1000).optional(),
});

/** Phase 12 M2, to the invitee: the request is sent; the host confirms it (or it expires). */
export const bookingRequestReceivedSchema = meeting({
  /** Withdraw the request. */
  manageUrl: linkSchema.optional(),
  expiresAt: instantSchema,
});

/** Phase 12 M2, to the owner: approve or decline with one click (each opens a confirm page). */
export const bookingApprovalRequestedSchema = meeting({
  inviteeEmail: z.email(),
  approveUrl: linkSchema,
  declineUrl: linkSchema,
  bookingUrl: linkSchema,
  expiresAt: instantSchema,
  answers: z.array(answerSchema).max(50).default([]),
});

/** Phase 12 M2, to the invitee: the host declined (with an optional note), or nobody answered. */
export const bookingRequestDeclinedSchema = meeting({
  expired: z.boolean(),
  ownerMessage: z.string().trim().max(1000).optional(),
  rebookUrl: linkSchema.optional(),
});

/**
 * Phase 9 M3: the booking's Google event was moved or deleted outside the app. The meeting fields
 * are the booking as it stands; a moved event also carries where Google has it now.
 */
export const bookingNeedsAttentionSchema = z
  .strictObject({
    ...meetingFields,
    bookingUrl: linkSchema,
    reason: z.enum(['moved', 'deleted']),
    googleStartUtc: instantSchema.optional(),
    googleEndUtc: instantSchema.optional(),
  })
  .refine(endsAfterStart, { message: 'endUtc must be after startUtc', path: ['endUtc'] })
  .refine(
    (data) =>
      data.reason === 'deleted' ||
      (data.googleStartUtc !== undefined && data.googleEndUtc !== undefined),
    { message: 'A moved event needs its new time', path: ['googleStartUtc'] },
  );

const actionFields = {
  name: nameSchema,
  link: linkSchema,
  expiresInMinutes: z.int().positive(),
};

export const accountVerifyEmailSchema = z.strictObject(actionFields);
export const accountResetPasswordSchema = z.strictObject(actionFields);
export const accountEmailChangeSchema = z.strictObject({ ...actionFields, newEmail: z.email() });
export const accountPasswordChangedSchema = z.strictObject({ name: nameSchema });
/** Phase 13 M0: an owner invited this person to co-host. */
export const accountCoHostInviteSchema = z.strictObject({
  ...actionFields,
  inviterName: nameSchema,
});
/** F01: what happened to the account's two-factor sign-in. */
export const TWO_FACTOR_EVENTS = [
  'enabled',
  'disabled',
  'recovery-code-used',
  'too-many-attempts',
] as const;
/** F01: a security notice about two-factor sign-in (never suppressible: ACCOUNT). */
export const accountTwoFactorNoticeSchema = z
  .strictObject({
    name: nameSchema,
    event: z.enum(TWO_FACTOR_EVENTS),
    /** recovery-code-used: how many unused codes remain. */
    recoveryCodesLeft: z.int().min(0).max(10).optional(),
  })
  .refine((data) => data.event !== 'recovery-code-used' || data.recoveryCodesLeft !== undefined, {
    message: 'Say how many recovery codes are left',
    path: ['recoveryCodesLeft'],
  });
export const accountEmailChangedNoticeSchema = z.strictObject({
  name: nameSchema,
  newEmail: z.email(),
});
/** Phase 9 M6: the yearly job closed next year's public holidays; the owner reviews them. */
export const accountHolidaysReviewSchema = z.strictObject({
  name: nameSchema,
  countryName: z.string().trim().min(1).max(100),
  year: z.int().min(2000).max(2100),
  imported: z.int().nonnegative(),
  reviewUrl: linkSchema,
});

/** Phase 11 M4: what every poll email names. */
const pollFields = {
  name: nameSchema,
  pollTitle: z.string().trim().min(1).max(120),
  hostName: nameSchema,
  deadline: instantSchema,
  timeZone: zoneSchema,
};

/** An invited person's personal voting link. */
export const pollInviteSchema = z.strictObject({ ...pollFields, link: linkSchema });

/** After voting: the link to change the answers. */
export const pollVoteReceiptSchema = z.strictObject({ ...pollFields, link: linkSchema });

/** The owner cancelled the poll before choosing a time. */
export const pollCancelledSchema = z.strictObject(pollFields);

/** M5: a voter who is not attending hears which time was chosen. */
export const pollFinalizedSchema = z.strictObject({
  ...pollFields,
  startUtc: instantSchema,
  endUtc: instantSchema,
});

/** M5: an invitee has not voted; voting closes in about a day. */
export const pollReminderSchema = z.strictObject({ ...pollFields, link: linkSchema });

/** M5, to the owner: voting closes tomorrow; the leader so far. */
export const pollOwnerClosingSchema = z.strictObject({
  ...pollFields,
  summary: z.string().trim().min(1).max(500),
  link: linkSchema,
});

/** M5, to the owner: voting closed; results and a link to finalize. */
export const pollOwnerClosedSchema = pollOwnerClosingSchema;

/** Pre-rendered mail submitted through MailerPort.send() (M6 engine adapter). */
/** A `YYYY-MM-DD` date in the owner's zone (digests). */
export const localDateSchema = z.iso.date();

const countSchema = z.int().min(0).max(100_000);

/** One meeting in a digest list (times shown in the digest's zone). */
const digestMeetingSchema = z
  .strictObject({
    eventTitle: z.string().trim().min(1).max(200),
    inviteeName: nameSchema,
    startUtc: instantSchema,
    endUtc: instantSchema,
    location: locationSchema.default(null),
    bookingUrl: linkSchema,
  })
  .refine(endsAfterStart, { message: 'endUtc must be after startUtc', path: ['endUtc'] });

/** A digest never lists more than this; the rest is in the app. */
export const DIGEST_MEETINGS_MAX = 100;

const digestFields = {
  name: nameSchema,
  recipientTimeZone: zoneSchema,
  timeFormat: z.enum(['H12', 'H24']).default('H24'),
  locale: z.string().min(2).max(35).default('en-GB'),
  bookingsUrl: linkSchema,
  preferencesUrl: linkSchema,
};

/** Phase 10 M5: the owner's meetings for `date`, and what needs a look. */
export const digestAgendaSchema = z.strictObject({
  ...digestFields,
  date: localDateSchema,
  meetings: z.array(digestMeetingSchema).max(DIGEST_MEETINGS_MAX),
  needsAttention: countSchema,
  emailIssues: countSchema,
  /** Phase 12 approvals; 0 until then. */
  pendingApprovals: countSchema.default(0),
});

/** Phase 10 M5: the week that ended (`weekStart` … +6 days) and the 7 days ahead. */
export const digestWeeklySchema = z.strictObject({
  ...digestFields,
  weekStart: localDateSchema,
  lastWeek: z.strictObject({
    meetings: countSchema,
    cancellations: countSchema,
    reschedules: countSchema,
    noShows: countSchema,
    meetingMinutes: z.int().min(0).max(10_080),
  }),
  nextWeek: z.array(digestMeetingSchema).max(DIGEST_MEETINGS_MAX),
});

/** Phase 10 M7: one delivery alert to the owner (wording from the shared `describeAlert`). */
export const alertDeliverySchema = z.strictObject({
  title: z.string().trim().min(1).max(200),
  summary: z.string().trim().min(1).max(1000),
  severity: z.enum(['WARNING', 'CRITICAL']),
  overviewUrl: linkSchema,
  runbookUrl: linkSchema.optional(),
});

export const rawSchema = z.strictObject({
  subject: z.string().min(1).max(998),
  html: z.string().min(1),
  text: z.string().min(1),
});

export type BookingConfirmedInviteeData = z.output<typeof bookingConfirmedInviteeSchema>;
export type BookingConfirmedOwnerData = z.output<typeof bookingConfirmedOwnerSchema>;
export type BookingRescheduledData = z.output<typeof bookingRescheduledSchema>;
export type BookingCancelledData = z.output<typeof bookingCancelledSchema>;
export type BookingHostChangedData = z.output<typeof bookingHostChangedSchema>;
export type BookingNeedsAttentionData = z.output<typeof bookingNeedsAttentionSchema>;
export type BookingReminderData = z.output<typeof bookingReminderSchema>;
export type BookingFollowUpData = z.output<typeof bookingFollowUpSchema>;
export type BookingRescheduleRequestedData = z.output<typeof bookingRescheduleRequestedSchema>;
export type BookingRequestReceivedData = z.output<typeof bookingRequestReceivedSchema>;
export type BookingApprovalRequestedData = z.output<typeof bookingApprovalRequestedSchema>;
export type BookingRequestDeclinedData = z.output<typeof bookingRequestDeclinedSchema>;
export type AccountActionData = z.output<typeof accountVerifyEmailSchema>;
export type AccountEmailChangeData = z.output<typeof accountEmailChangeSchema>;
export type AccountNoticeData = z.output<typeof accountPasswordChangedSchema>;
export type AccountCoHostInviteData = z.output<typeof accountCoHostInviteSchema>;
export type AccountEmailChangedNoticeData = z.output<typeof accountEmailChangedNoticeSchema>;
export type AccountTwoFactorNoticeData = z.output<typeof accountTwoFactorNoticeSchema>;
export type AccountHolidaysReviewData = z.output<typeof accountHolidaysReviewSchema>;
/** Phase 13 M6: what a waitlist entry waits for, as the email shows it. */
const waitlistTargetSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('SLOT'), startUtc: instantSchema, endUtc: instantSchema }),
  z.strictObject({ type: z.literal('DAY'), date: z.iso.date() }),
]);

const waitlistFields = {
  name: nameSchema,
  eventTitle: z.string().trim().min(1).max(200),
  hostName: nameSchema,
  recipientTimeZone: zoneSchema,
};

/** Phase 13 M6: on the waitlist, at this place in the line; the leave link. */
export const waitlistJoinedSchema = z.strictObject({
  ...waitlistFields,
  target: waitlistTargetSchema,
  position: z.int().min(1),
  leaveUrl: linkSchema,
});

/** Phase 13 M6: a time freed up: claim it before `expiresAt`. */
export const waitlistOfferSchema = z
  .strictObject({
    ...waitlistFields,
    startUtc: instantSchema,
    endUtc: instantSchema,
    expiresAt: instantSchema,
    claimUrl: linkSchema,
  })
  .refine(endsAfterStart, { message: 'endUtc must be after startUtc', path: ['endUtc'] });

/** Phase 13 M6: the claim window passed; the time went to the next person. */
export const waitlistExpiredSchema = z
  .strictObject({
    ...waitlistFields,
    startUtc: instantSchema,
    endUtc: instantSchema,
    rebookUrl: linkSchema,
  })
  .refine(endsAfterStart, { message: 'endUtc must be after startUtc', path: ['endUtc'] });

export type PollInviteData = z.output<typeof pollInviteSchema>;
export type PollVoteReceiptData = z.output<typeof pollVoteReceiptSchema>;
export type PollCancelledData = z.output<typeof pollCancelledSchema>;
export type PollFinalizedData = z.output<typeof pollFinalizedSchema>;
export type PollReminderData = z.output<typeof pollReminderSchema>;
export type PollOwnerClosingData = z.output<typeof pollOwnerClosingSchema>;
export type PollOwnerClosedData = z.output<typeof pollOwnerClosedSchema>;
export type DigestMeeting = z.output<typeof digestMeetingSchema>;
export type DigestAgendaData = z.output<typeof digestAgendaSchema>;
export type DigestWeeklyData = z.output<typeof digestWeeklySchema>;
export type AlertDeliveryData = z.output<typeof alertDeliverySchema>;
export type WaitlistJoinedData = z.output<typeof waitlistJoinedSchema>;
export type WaitlistOfferData = z.output<typeof waitlistOfferSchema>;
export type WaitlistExpiredData = z.output<typeof waitlistExpiredSchema>;
