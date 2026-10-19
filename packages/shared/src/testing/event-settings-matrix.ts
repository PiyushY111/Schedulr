import type { EventSettingsInput } from '../schemas/event-settings';

export const VALID_EVENT_SETTINGS: EventSettingsInput = {
  bufferBeforeMin: 0,
  bufferAfterMin: 10,
  minNoticeMin: 240,
  window: { type: 'ROLLING', days: 60, businessDays: false },
  slotStepMin: null,
  dailyLimit: null,
  weeklyLimit: null,
  scheduleId: null,
  guests: { allow: false },
  redirectUrl: null,
  timeZone: { mode: 'INVITEE' },
  reschedulePolicy: {
    rescheduleMinNoticeMin: null,
    cancelMinNoticeMin: null,
    maxReschedules: null,
  },
  reminders: { offsetsMin: [1440, 60], invitee: true, owner: true },
  followUp: { enabled: false, offsetMin: 60, feedback: { mode: 'BUILTIN' } },
  seats: null,
  approval: { required: false, expiryHours: 24 },
  recurring: { enabled: false, allowedFreqs: ['WEEKLY'], maxCount: 6 },
  waitlist: { enabled: false, maxEntries: 20 },
};

export const MATRIX_SCHEDULE_ID = '0b1c8a1e-3f7e-4c1a-9b7a-2a4f8f7b9c10';

export interface EventSettingsMatrixRow {
  name: string;
  input: Partial<EventSettingsInput> | Record<string, unknown>;
  valid: boolean;
  path?: (string | number)[];
}

/** Every rule, as one row each. `path` is where the UI shows the message. */
export const EVENT_SETTINGS_MATRIX: EventSettingsMatrixRow[] = [
  { name: 'the defaults', input: {}, valid: true },
  {
    name: 'a negative buffer before',
    input: { bufferBeforeMin: -5 },
    valid: false,
    path: ['bufferBeforeMin'],
  },
  {
    name: 'a 7-minute buffer (not a 5-minute step)',
    input: { bufferAfterMin: 7 },
    valid: false,
    path: ['bufferAfterMin'],
  },
  {
    name: 'a buffer over 4 hours',
    input: { bufferAfterMin: 245 },
    valid: false,
    path: ['bufferAfterMin'],
  },
  { name: 'a 4-hour buffer', input: { bufferBeforeMin: 240 }, valid: true },
  { name: 'negative notice', input: { minNoticeMin: -1 }, valid: false, path: ['minNoticeMin'] },
  {
    name: 'notice over 90 days',
    input: { minNoticeMin: 129_601 },
    valid: false,
    path: ['minNoticeMin'],
  },
  { name: 'notice of exactly 90 days', input: { minNoticeMin: 129_600 }, valid: true },
  {
    name: 'a rolling window of 0 days',
    input: { window: { type: 'ROLLING', days: 0, businessDays: false } },
    valid: false,
    path: ['window', 'days'],
  },
  {
    name: 'a rolling window of 366 days',
    input: { window: { type: 'ROLLING', days: 366, businessDays: true } },
    valid: false,
    path: ['window', 'days'],
  },
  {
    name: 'a rolling window in business days',
    input: { window: { type: 'ROLLING', days: 20, businessDays: true } },
    valid: true,
  },
  {
    name: 'a range ending before it starts',
    input: { window: { type: 'RANGE', start: '2026-10-10', end: '2026-10-01' } },
    valid: false,
    path: ['window', 'end'],
  },
  {
    name: 'a one-day range',
    input: { window: { type: 'RANGE', start: '2026-10-10', end: '2026-10-10' } },
    valid: true,
  },
  {
    name: 'a range with an impossible date',
    input: { window: { type: 'RANGE', start: '2026-02-30', end: '2026-03-10' } },
    valid: false,
    path: ['window', 'start'],
  },
  { name: 'an indefinite window', input: { window: { type: 'INDEFINITE' } }, valid: true },
  {
    name: 'an unknown window type',
    input: { window: { type: 'FOREVER' } },
    valid: false,
    path: ['window', 'type'],
  },
  { name: 'a listed slot step', input: { slotStepMin: 15 }, valid: true },
  {
    name: 'an unlisted slot step',
    input: { slotStepMin: 25 },
    valid: false,
    path: ['slotStepMin'],
  },
  { name: 'a daily limit of 0', input: { dailyLimit: 0 }, valid: false, path: ['dailyLimit'] },
  { name: 'a daily limit of 51', input: { dailyLimit: 51 }, valid: false, path: ['dailyLimit'] },
  {
    name: 'a weekly limit of 251',
    input: { weeklyLimit: 251 },
    valid: false,
    path: ['weeklyLimit'],
  },
  {
    name: 'a weekly limit below the daily limit',
    input: { dailyLimit: 5, weeklyLimit: 3 },
    valid: false,
    path: ['weeklyLimit'],
  },
  { name: 'equal daily and weekly limits', input: { dailyLimit: 5, weeklyLimit: 5 }, valid: true },
  { name: 'a schedule id', input: { scheduleId: MATRIX_SCHEDULE_ID }, valid: true },
  {
    name: 'a malformed schedule id',
    input: { scheduleId: 'abc' },
    valid: false,
    path: ['scheduleId'],
  },
  {
    name: 'guests allowed with max 0',
    input: { guests: { allow: true, max: 0 } },
    valid: false,
    path: ['guests', 'max'],
  },
  {
    name: 'guests allowed with max 11',
    input: { guests: { allow: true, max: 11 } },
    valid: false,
    path: ['guests', 'max'],
  },
  { name: 'guests allowed with max 3', input: { guests: { allow: true, max: 3 } }, valid: true },
  { name: 'an https redirect', input: { redirectUrl: 'https://example.com/thanks' }, valid: true },
  {
    name: 'an http redirect',
    input: { redirectUrl: 'http://example.com/thanks' },
    valid: false,
    path: ['redirectUrl'],
  },
  {
    name: 'a javascript: redirect',
    input: { redirectUrl: 'javascript:alert(1)' },
    valid: false,
    path: ['redirectUrl'],
  },
  {
    name: 'a redirect with credentials',
    input: { redirectUrl: 'https://user:pw@example.com' },
    valid: false,
    path: ['redirectUrl'],
  },
  {
    name: 'a redirect that is not a URL',
    input: { redirectUrl: 'not a url' },
    valid: false,
    path: ['redirectUrl'],
  },
  {
    name: 'a redirect over 2048 characters',
    input: { redirectUrl: `https://example.com/${'a'.repeat(2040)}` },
    valid: false,
    path: ['redirectUrl'],
  },
  {
    name: 'a fixed time zone',
    input: { timeZone: { mode: 'FIXED', zone: 'Asia/Kolkata' } },
    valid: true,
  },
  {
    name: 'FIXED without a zone',
    input: { timeZone: { mode: 'FIXED' } },
    valid: false,
    path: ['timeZone', 'zone'],
  },
  {
    name: 'FIXED with an unknown zone',
    input: { timeZone: { mode: 'FIXED', zone: 'Mars/Base' } },
    valid: false,
    path: ['timeZone', 'zone'],
  },
  {
    name: 'INVITEE with a zone',
    input: { timeZone: { mode: 'INVITEE', zone: 'UTC' } },
    valid: false,
    path: ['timeZone'],
  },
  {
    name: 'a reschedule notice over 30 days',
    input: {
      reschedulePolicy: {
        rescheduleMinNoticeMin: 43_201,
        cancelMinNoticeMin: null,
        maxReschedules: null,
      },
    },
    valid: false,
    path: ['reschedulePolicy', 'rescheduleMinNoticeMin'],
  },
  {
    name: 'more than 10 reschedules',
    input: {
      reschedulePolicy: {
        rescheduleMinNoticeMin: null,
        cancelMinNoticeMin: 60,
        maxReschedules: 11,
      },
    },
    valid: false,
    path: ['reschedulePolicy', 'maxReschedules'],
  },
  {
    name: 'a full reschedule policy',
    input: {
      reschedulePolicy: { rescheduleMinNoticeMin: 1440, cancelMinNoticeMin: 60, maxReschedules: 2 },
    },
    valid: true,
  },
  {
    name: 'no reminders at all',
    input: { reminders: { offsetsMin: [], invitee: false, owner: false } },
    valid: true,
  },
  {
    name: 'reminders at the bounds (5 min, 7 days)',
    input: { reminders: { offsetsMin: [10_080, 5], invitee: true, owner: false } },
    valid: true,
  },
  {
    name: 'a reminder under 5 minutes',
    input: { reminders: { offsetsMin: [3], invitee: true, owner: true } },
    valid: false,
    path: ['reminders', 'offsetsMin', 0],
  },
  {
    name: 'a reminder over 7 days',
    input: { reminders: { offsetsMin: [20_000], invitee: true, owner: true } },
    valid: false,
    path: ['reminders', 'offsetsMin', 0],
  },
  {
    name: 'six reminders',
    input: { reminders: { offsetsMin: [5, 10, 15, 20, 25, 30], invitee: true, owner: true } },
    valid: false,
    path: ['reminders', 'offsetsMin'],
  },
  {
    name: 'the same reminder twice',
    input: { reminders: { offsetsMin: [60, 60], invitee: true, owner: true } },
    valid: false,
    path: ['reminders', 'offsetsMin'],
  },
  {
    name: 'a follow-up an hour after, built-in feedback',
    input: { followUp: { enabled: true, offsetMin: 60, feedback: { mode: 'BUILTIN' } } },
    valid: true,
  },
  {
    name: 'a follow-up right at the end, external feedback',
    input: {
      followUp: {
        enabled: true,
        offsetMin: 0,
        feedback: { mode: 'EXTERNAL', url: 'https://forms.example.com/meeting' },
      },
    },
    valid: true,
  },
  {
    name: 'a follow-up a week after (the maximum)',
    input: { followUp: { enabled: true, offsetMin: 10_080, feedback: { mode: 'BUILTIN' } } },
    valid: true,
  },
  {
    name: 'a follow-up more than a week after',
    input: { followUp: { enabled: true, offsetMin: 10_081, feedback: { mode: 'BUILTIN' } } },
    valid: false,
    path: ['followUp', 'offsetMin'],
  },
  {
    name: 'external feedback over plain http',
    input: {
      followUp: {
        enabled: false,
        offsetMin: 60,
        feedback: { mode: 'EXTERNAL', url: 'http://forms.example.com' },
      },
    },
    valid: false,
    path: ['followUp', 'feedback', 'url'],
  },
  {
    name: 'external feedback without a link',
    input: { followUp: { enabled: true, offsetMin: 60, feedback: { mode: 'EXTERNAL' } } },
    valid: false,
    path: ['followUp', 'feedback', 'url'],
  },
  { name: 'an unknown key', input: { surprise: true }, valid: false },
  { name: 'a group of 10', input: { seats: { limit: 10, showAttendees: false } }, valid: true },
  {
    name: 'a group of 2 showing attendees (the minimum)',
    input: { seats: { limit: 2, showAttendees: true } },
    valid: true,
  },
  {
    name: 'a group of 500 (the maximum)',
    input: { seats: { limit: 500, showAttendees: false } },
    valid: true,
  },
  { name: 'explicitly one-on-one', input: { seats: null }, valid: true },
  {
    name: 'seats left out (the full object is required)',
    input: { seats: undefined },
    valid: false,
    path: ['seats'],
  },
  {
    name: 'a one-seat group',
    input: { seats: { limit: 1, showAttendees: false } },
    valid: false,
    path: ['seats', 'limit'],
  },
  {
    name: 'a group over 500',
    input: { seats: { limit: 501, showAttendees: false } },
    valid: false,
    path: ['seats', 'limit'],
  },
  {
    name: 'a group without the attendee-list choice',
    input: { seats: { limit: 10 } },
    valid: false,
    path: ['seats', 'showAttendees'],
  },
  {
    name: 'approval with a 1-hour expiry',
    input: { approval: { required: true, expiryHours: 1 } },
    valid: true,
  },
  {
    name: 'approval with a week’s expiry',
    input: { approval: { required: true, expiryHours: 168 } },
    valid: true,
  },
  {
    name: 'an approval expiry of 0 hours',
    input: { approval: { required: true, expiryHours: 0 } },
    valid: false,
    path: ['approval', 'expiryHours'],
  },
  {
    name: 'an approval expiry over a week',
    input: { approval: { required: true, expiryHours: 169 } },
    valid: false,
    path: ['approval', 'expiryHours'],
  },
  {
    name: 'approval left out',
    input: { approval: undefined },
    valid: false,
    path: ['approval'],
  },
  {
    name: 'a group that allows guests',
    input: { seats: { limit: 10, showAttendees: false }, guests: { allow: true, max: 2 } },
    valid: false,
    path: ['guests'],
  },
  {
    name: 'a series weekly or biweekly, up to 24 times',
    input: { recurring: { enabled: true, allowedFreqs: ['WEEKLY', 'BIWEEKLY'], maxCount: 24 } },
    valid: true,
  },
  {
    name: 'a series of at most 1',
    input: { recurring: { enabled: true, allowedFreqs: ['WEEKLY'], maxCount: 1 } },
    valid: false,
    path: ['recurring', 'maxCount'],
  },
  {
    name: 'a series of 25',
    input: { recurring: { enabled: true, allowedFreqs: ['WEEKLY'], maxCount: 25 } },
    valid: false,
    path: ['recurring', 'maxCount'],
  },
  {
    name: 'a series without a frequency',
    input: { recurring: { enabled: true, allowedFreqs: [], maxCount: 6 } },
    valid: false,
    path: ['recurring', 'allowedFreqs'],
  },
  {
    name: 'a frequency listed twice',
    input: { recurring: { enabled: true, allowedFreqs: ['WEEKLY', 'WEEKLY'], maxCount: 6 } },
    valid: false,
    path: ['recurring', 'allowedFreqs'],
  },
  {
    name: 'a monthly series',
    input: { recurring: { enabled: true, allowedFreqs: ['MONTHLY'], maxCount: 6 } },
    valid: false,
    path: ['recurring', 'allowedFreqs', 0],
  },
  {
    name: 'a repeating group event',
    input: {
      seats: { limit: 10, showAttendees: false },
      recurring: { enabled: true, allowedFreqs: ['WEEKLY'], maxCount: 6 },
    },
    valid: false,
    path: ['recurring'],
  },
  {
    name: 'a repeating event that needs approval',
    input: {
      approval: { required: true, expiryHours: 24 },
      recurring: { enabled: true, allowedFreqs: ['WEEKLY'], maxCount: 6 },
    },
    valid: false,
    path: ['recurring'],
  },
  {
    name: 'a group event with repeating switched off',
    input: {
      seats: { limit: 10, showAttendees: false },
      recurring: { enabled: false, allowedFreqs: ['WEEKLY'], maxCount: 6 },
    },
    valid: true,
  },
  {
    name: 'recurring left out',
    input: { recurring: undefined },
    valid: false,
    path: ['recurring'],
  },
  {
    name: 'a waitlist of up to 100 per time',
    input: { waitlist: { enabled: true, maxEntries: 100 } },
    valid: true,
  },
  {
    name: 'a waitlist of nobody',
    input: { waitlist: { enabled: true, maxEntries: 0 } },
    valid: false,
    path: ['waitlist', 'maxEntries'],
  },
  {
    name: 'a waitlist over 100',
    input: { waitlist: { enabled: true, maxEntries: 101 } },
    valid: false,
    path: ['waitlist', 'maxEntries'],
  },
  {
    name: 'a group event with a waitlist',
    input: {
      seats: { limit: 2, showAttendees: false },
      waitlist: { enabled: true, maxEntries: 5 },
    },
    valid: true,
  },
  {
    name: 'waitlist left out',
    input: { waitlist: undefined },
    valid: false,
    path: ['waitlist'],
  },
];
