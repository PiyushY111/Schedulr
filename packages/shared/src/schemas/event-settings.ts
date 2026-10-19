import { z } from 'zod';

import { httpsUrl, ianaTimeZone, isoDate } from './common';

/** Allowed "start a slot every N minutes" values; null means "every booked duration". */
export const SLOT_STEPS = [5, 10, 15, 20, 30, 45, 60, 90, 120] as const;

const NINETY_DAYS_MIN = 129_600;
const SEVEN_DAYS_MIN = 10_080;

/** Phase 7 D9; mirrors the `event_type_settings_reminder_offsets_valid` check constraint. */
export const REMINDER_LIMITS = {
  minOffsetMin: 5,
  maxOffsetMin: SEVEN_DAYS_MIN,
  maxCount: 5,
} as const;
export const DEFAULT_REMINDERS = { offsetsMin: [1440, 60], invitee: true, owner: true };
const THIRTY_DAYS_MIN = 43_200;

/** A whole number, worded for people: an emptied number input arrives as NaN. */
const whole = () => z.number({ error: 'Enter a whole number' }).int('Enter a whole number');

/** Unknown keys are rejected (strict objects) with a sentence rather than Zod's wording. */
const unknownKeys = (message: string) => ({
  error: (issue: { code?: string }) => (issue.code === 'unrecognized_keys' ? message : undefined),
});
const UNKNOWN_SETTING = 'Remove settings this version does not know';

const buffer = whole()
  .min(0, 'Use 0 or more minutes')
  .max(240, 'Use at most 4 hours')
  .multipleOf(5, 'Use a multiple of 5 minutes');

const policyNotice = whole()
  .min(0, 'Use 0 or more minutes')
  .max(THIRTY_DAYS_MIN, 'Use at most 30 days')
  .nullable();

const window = z.discriminatedUnion(
  'type',
  [
    z.strictObject({
      type: z.literal('ROLLING'),
      days: whole().min(1, 'Use at least 1 day').max(365, 'Use at most 365 days'),
      businessDays: z.boolean(),
    }),
    z
      .strictObject({ type: z.literal('RANGE'), start: isoDate, end: isoDate })
      .refine((range) => range.end >= range.start, {
        path: ['end'],
        message: 'The end date must be on or after the start date',
      }),
    z.strictObject({ type: z.literal('INDEFINITE') }),
  ],
  { error: 'Choose how far ahead people can book' },
);

const guests = z.discriminatedUnion('allow', [
  z.strictObject({ allow: z.literal(false) }),
  z.strictObject({
    allow: z.literal(true),
    max: whole().min(1, 'Allow at least 1 guest').max(10, 'Allow at most 10 guests'),
  }),
]);

const timeZone = z.discriminatedUnion('mode', [
  z.strictObject(
    { mode: z.literal('INVITEE') },
    unknownKeys('A fixed zone applies only when everyone sees one zone'),
  ),
  z.strictObject({
    mode: z.literal('FIXED'),
    zone: z.string({ error: 'Choose a time zone' }).pipe(ianaTimeZone),
  }),
]);

const reminders = z.strictObject({
  offsetsMin: z
    .array(
      whole()
        .min(REMINDER_LIMITS.minOffsetMin, 'Remind at least 5 minutes before')
        .max(REMINDER_LIMITS.maxOffsetMin, 'Remind at most 7 days before'),
    )
    .max(REMINDER_LIMITS.maxCount, 'Use at most 5 reminders')
    .refine((offsets) => new Set(offsets).size === offsets.length, 'Each reminder time only once'),
  invitee: z.boolean(),
  owner: z.boolean(),
});

/** Phase 10 M3: the post-meeting follow-up email (decision D3 for the feedback target). */
export const FOLLOW_UP_LIMITS = { maxOffsetMin: SEVEN_DAYS_MIN } as const;
export const DEFAULT_FOLLOW_UP = {
  enabled: false,
  offsetMin: 60,
  feedback: { mode: 'BUILTIN' as const },
};

const followUp = z.strictObject({
  enabled: z.boolean(),
  offsetMin: whole()
    .min(0, 'Use 0 or more minutes')
    .max(FOLLOW_UP_LIMITS.maxOffsetMin, 'Send it at most 7 days after the meeting'),
  feedback: z.discriminatedUnion(
    'mode',
    [
      z.strictObject({ mode: z.literal('BUILTIN') }),
      z.strictObject({
        mode: z.literal('EXTERNAL'),
        url: z.string({ error: 'Add the feedback page’s https link' }).pipe(httpsUrl),
      }),
    ],
    { error: 'Choose where feedback goes' },
  ),
});

/** Phase 12: seats per group session (mirrors the `event_type_settings_seat_limit` check). */
export const SEAT_LIMITS = { min: 2, max: 500 } as const;

/** Phase 12: set exactly for GROUP events; saving it makes the event GROUP (null: one-on-one). */
const seats = z
  .strictObject(
    {
      limit: whole()
        .min(SEAT_LIMITS.min, 'Allow at least 2 people')
        .max(SEAT_LIMITS.max, 'Allow at most 500 people'),
      /** Invitees see who else joined (first names only). */
      showAttendees: z.boolean({ error: 'Choose whether invitees see who else joined' }),
    },
    { error: 'Choose one-on-one or a group' },
  )
  .nullable();

/** Phase 12 M2: hours an unanswered request waits (mirrors `event_type_settings_approval_expiry`). */
export const APPROVAL_EXPIRY_LIMITS = { minHours: 1, maxHours: 168, defaultHours: 24 } as const;

/** Phase 12 M2: bookings wait for the owner's yes; unanswered ones expire after `expiryHours`. */
const approval = z.strictObject(
  {
    required: z.boolean({ error: 'Choose whether you approve each booking' }),
    expiryHours: whole()
      .min(APPROVAL_EXPIRY_LIMITS.minHours, 'Wait at least 1 hour')
      .max(APPROVAL_EXPIRY_LIMITS.maxHours, 'Wait at most 7 days (168 hours)'),
  },
  { error: 'Choose whether you approve each booking' },
);

/** Phase 13 M5: how often a series repeats (monthly and custom rules are out of scope). */
export const RECURRENCE_FREQS = ['WEEKLY', 'BIWEEKLY'] as const;
export type RecurrenceFrequency = (typeof RECURRENCE_FREQS)[number];
/** Mirrors `event_type_settings_recurring_max_count` and the series count check. */
export const RECURRING_LIMITS = { minCount: 2, maxCount: 24 } as const;
export const DEFAULT_RECURRING = { enabled: false, allowedFreqs: ['WEEKLY' as const], maxCount: 6 };

/** Phase 13 M5: invitees may book the same time weekly or every other week, up to `maxCount`. */
const recurring = z.strictObject(
  {
    enabled: z.boolean({ error: 'Choose whether people can book a series' }),
    allowedFreqs: z
      .array(z.enum(RECURRENCE_FREQS, { error: 'Choose weekly or every two weeks' }))
      .min(1, 'Choose at least one frequency')
      .refine((freqs) => new Set(freqs).size === freqs.length, 'Choose each frequency once'),
    maxCount: whole()
      .min(RECURRING_LIMITS.minCount, 'Allow at least 2 meetings')
      .max(RECURRING_LIMITS.maxCount, 'Allow at most 24 meetings'),
  },
  { error: 'Choose whether people can book a series' },
);

/** Phase 13 M6: people waiting per time (or day); mirrors `event_type_settings_waitlist_max`. */
export const WAITLIST_LIMITS = { minEntries: 1, maxEntries: 100, defaultEntries: 20 } as const;

/** Phase 13 M6: invitees may wait for a full time; a freed one is offered to the first. */
const waitlist = z.strictObject(
  {
    enabled: z.boolean({ error: 'Choose whether people can join a waitlist' }),
    maxEntries: whole()
      .min(WAITLIST_LIMITS.minEntries, 'Allow at least 1 person')
      .max(WAITLIST_LIMITS.maxEntries, 'Allow at most 100 people'),
  },
  { error: 'Choose whether people can join a waitlist' },
);

/**
 * The full settings object (PUT semantics). Nested unions make invalid combinations
 * unrepresentable; `toSettingsRow` / `fromSettingsRow` flatten to and from the table columns.
 */
export const eventSettingsSchema = z
  .strictObject(
    {
      bufferBeforeMin: buffer,
      bufferAfterMin: buffer,
      minNoticeMin: whole()
        .min(0, 'Use 0 or more minutes')
        .max(NINETY_DAYS_MIN, 'Use at most 90 days'),
      window,
      slotStepMin: whole()
        .refine((step) => (SLOT_STEPS as readonly number[]).includes(step), 'Choose a listed step')
        .nullable(),
      dailyLimit: whole().min(1, 'Use at least 1').max(50, 'Use at most 50').nullable(),
      weeklyLimit: whole().min(1, 'Use at least 1').max(250, 'Use at most 250').nullable(),
      scheduleId: z.uuid('Choose a schedule').nullable(),
      guests,
      redirectUrl: httpsUrl.nullable(),
      timeZone,
      reschedulePolicy: z.strictObject({
        rescheduleMinNoticeMin: policyNotice,
        cancelMinNoticeMin: policyNotice,
        maxReschedules: whole().min(0, 'Use 0 or more').max(10, 'Use at most 10').nullable(),
      }),
      /** Phase 7 M7: affects bookings made after the change. */
      reminders,
      /** Phase 10 M3: the post-meeting follow-up email (DEFAULT_FOLLOW_UP for new event types). */
      followUp,
      /** Phase 12: a group event's seats; null = one-on-one. */
      seats,
      /** Phase 12 M2: requests wait for the owner's approval. */
      approval,
      /** Phase 13 M5: recurring bookings. */
      recurring,
      /** Phase 13 M6: a waitlist for full times. */
      waitlist,
    },
    unknownKeys(UNKNOWN_SETTING),
  )
  .superRefine((settings, ctx) => {
    // Guests take no seat, so a group event has none (each person joins on their own).
    if (settings.seats !== null && settings.guests.allow) {
      ctx.addIssue({
        code: 'custom',
        path: ['guests'],
        message: 'Group events have no guests: each person books their own seat',
      });
    }
    // Phase 13 M5: a series is one invitee's meetings; groups and requests are out of scope.
    if (settings.recurring.enabled && settings.seats !== null) {
      ctx.addIssue({
        code: 'custom',
        path: ['recurring'],
        message: 'Group events cannot be booked as a series',
      });
    } else if (settings.recurring.enabled && settings.approval.required) {
      ctx.addIssue({
        code: 'custom',
        path: ['recurring'],
        message: 'Events that need your approval cannot be booked as a series',
      });
    }
    if (
      settings.dailyLimit !== null &&
      settings.weeklyLimit !== null &&
      settings.weeklyLimit < settings.dailyLimit
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['weeklyLimit'],
        message: 'Weekly limit must be at least the daily limit',
      });
    }
  });

export type EventSettingsInput = z.input<typeof eventSettingsSchema>;
export type EventSettings = z.output<typeof eventSettingsSchema>;

/** The `event_type_settings` columns (dates as YYYY-MM-DD; the repository converts to Date). */
export interface SettingsRow {
  bufferBeforeMin: number;
  bufferAfterMin: number;
  minNoticeMin: number;
  windowType: 'ROLLING' | 'RANGE' | 'INDEFINITE';
  windowRollingDays: number | null;
  windowBusinessDays: boolean;
  windowStartDate: string | null;
  windowEndDate: string | null;
  slotStepMin: number | null;
  dailyLimit: number | null;
  weeklyLimit: number | null;
  scheduleId: string | null;
  allowGuests: boolean;
  maxGuests: number;
  redirectUrl: string | null;
  timeZoneMode: 'INVITEE' | 'FIXED';
  fixedTimeZone: string | null;
  rescheduleMinNoticeMin: number | null;
  cancelMinNoticeMin: number | null;
  maxReschedules: number | null;
  reminderOffsetsMin: number[];
  remindInvitee: boolean;
  remindOwner: boolean;
  followUpEnabled: boolean;
  followUpOffsetMin: number;
  feedbackMode: 'BUILTIN' | 'EXTERNAL';
  feedbackUrl: string | null;
  seatLimit: number | null;
  showAttendees: boolean;
  requiresApproval: boolean;
  approvalExpiryHours: number;
  recurringEnabled: boolean;
  recurringFreqs: RecurrenceFrequency[];
  recurringMaxCount: number;
  waitlistEnabled: boolean;
  waitlistMaxEntries: number;
}

function windowColumns(settingsWindow: EventSettings['window']) {
  switch (settingsWindow.type) {
    case 'ROLLING':
      return {
        windowType: 'ROLLING' as const,
        windowRollingDays: settingsWindow.days,
        windowBusinessDays: settingsWindow.businessDays,
        windowStartDate: null,
        windowEndDate: null,
      };
    case 'RANGE':
      return {
        windowType: 'RANGE' as const,
        windowRollingDays: null,
        windowBusinessDays: false,
        windowStartDate: settingsWindow.start,
        windowEndDate: settingsWindow.end,
      };
    case 'INDEFINITE':
      return {
        windowType: 'INDEFINITE' as const,
        windowRollingDays: null,
        windowBusinessDays: false,
        windowStartDate: null,
        windowEndDate: null,
      };
  }
}

export function toSettingsRow(settings: EventSettings): SettingsRow {
  return {
    bufferBeforeMin: settings.bufferBeforeMin,
    bufferAfterMin: settings.bufferAfterMin,
    minNoticeMin: settings.minNoticeMin,
    ...windowColumns(settings.window),
    slotStepMin: settings.slotStepMin,
    dailyLimit: settings.dailyLimit,
    weeklyLimit: settings.weeklyLimit,
    scheduleId: settings.scheduleId,
    allowGuests: settings.guests.allow,
    maxGuests: settings.guests.allow ? settings.guests.max : 0,
    redirectUrl: settings.redirectUrl,
    timeZoneMode: settings.timeZone.mode,
    fixedTimeZone: settings.timeZone.mode === 'FIXED' ? settings.timeZone.zone : null,
    ...settings.reschedulePolicy,
    // Stored longest first, like the reminders are sent.
    reminderOffsetsMin: [...settings.reminders.offsetsMin].sort((a, b) => b - a),
    remindInvitee: settings.reminders.invitee,
    remindOwner: settings.reminders.owner,
    followUpEnabled: settings.followUp.enabled,
    followUpOffsetMin: settings.followUp.offsetMin,
    feedbackMode: settings.followUp.feedback.mode,
    feedbackUrl:
      settings.followUp.feedback.mode === 'EXTERNAL' ? settings.followUp.feedback.url : null,
    seatLimit: settings.seats?.limit ?? null,
    showAttendees: settings.seats?.showAttendees ?? false,
    requiresApproval: settings.approval.required,
    approvalExpiryHours: settings.approval.expiryHours,
    recurringEnabled: settings.recurring.enabled,
    recurringFreqs: [...settings.recurring.allowedFreqs],
    recurringMaxCount: settings.recurring.maxCount,
    waitlistEnabled: settings.waitlist.enabled,
    waitlistMaxEntries: settings.waitlist.maxEntries,
  };
}

function windowOf(row: SettingsRow): EventSettings['window'] {
  if (row.windowType === 'RANGE' && row.windowStartDate !== null && row.windowEndDate !== null) {
    return { type: 'RANGE', start: row.windowStartDate, end: row.windowEndDate };
  }
  if (row.windowType === 'ROLLING' && row.windowRollingDays !== null) {
    return { type: 'ROLLING', days: row.windowRollingDays, businessDays: row.windowBusinessDays };
  }
  return { type: 'INDEFINITE' };
}

export function fromSettingsRow(row: SettingsRow): EventSettings {
  return {
    bufferBeforeMin: row.bufferBeforeMin,
    bufferAfterMin: row.bufferAfterMin,
    minNoticeMin: row.minNoticeMin,
    window: windowOf(row),
    slotStepMin: row.slotStepMin,
    dailyLimit: row.dailyLimit,
    weeklyLimit: row.weeklyLimit,
    scheduleId: row.scheduleId,
    guests: row.allowGuests ? { allow: true, max: row.maxGuests } : { allow: false },
    redirectUrl: row.redirectUrl,
    timeZone:
      row.timeZoneMode === 'FIXED' && row.fixedTimeZone !== null
        ? { mode: 'FIXED', zone: row.fixedTimeZone }
        : { mode: 'INVITEE' },
    reschedulePolicy: {
      rescheduleMinNoticeMin: row.rescheduleMinNoticeMin,
      cancelMinNoticeMin: row.cancelMinNoticeMin,
      maxReschedules: row.maxReschedules,
    },
    reminders: {
      offsetsMin: row.reminderOffsetsMin,
      invitee: row.remindInvitee,
      owner: row.remindOwner,
    },
    followUp: {
      enabled: row.followUpEnabled,
      offsetMin: row.followUpOffsetMin,
      feedback:
        row.feedbackMode === 'EXTERNAL' && row.feedbackUrl !== null
          ? { mode: 'EXTERNAL', url: row.feedbackUrl }
          : { mode: 'BUILTIN' },
    },
    seats:
      row.seatLimit === null ? null : { limit: row.seatLimit, showAttendees: row.showAttendees },
    approval: { required: row.requiresApproval, expiryHours: row.approvalExpiryHours },
    recurring: {
      enabled: row.recurringEnabled,
      allowedFreqs: [...row.recurringFreqs],
      maxCount: row.recurringMaxCount,
    },
    waitlist: { enabled: row.waitlistEnabled, maxEntries: row.waitlistMaxEntries },
  };
}
