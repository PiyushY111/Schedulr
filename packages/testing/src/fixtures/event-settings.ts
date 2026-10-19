import type { EventSettings } from '@scheduler/shared';

/** What a new event type gets (the column defaults). */
export const DEFAULT_EVENT_SETTINGS: EventSettings = {
  bufferBeforeMin: 0,
  bufferAfterMin: 0,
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

const settings = (patch: Partial<EventSettings>): EventSettings => ({
  ...DEFAULT_EVENT_SETTINGS,
  ...patch,
});

/**
 * Valid settings that must come back from PUT → GET unchanged: every union branch, nulls and
 * values, edge values. `scheduleId` stays null (a real schedule id is test-specific). RANGE dates
 * are far in the future so "not in the past" always holds.
 */
export const EVENT_SETTINGS_ROUND_TRIP: readonly (readonly [string, EventSettings])[] = [
  ['the defaults', DEFAULT_EVENT_SETTINGS],
  ['zero buffers and no notice', settings({ minNoticeMin: 0 })],
  ['4-hour buffers', settings({ bufferBeforeMin: 240, bufferAfterMin: 240 })],
  [
    'a 1-day rolling window',
    settings({ window: { type: 'ROLLING', days: 1, businessDays: false }, minNoticeMin: 60 }),
  ],
  [
    'a 365-day rolling window',
    settings({ window: { type: 'ROLLING', days: 365, businessDays: false } }),
  ],
  ['10 business days', settings({ window: { type: 'ROLLING', days: 10, businessDays: true } })],
  [
    'a one-day range',
    settings({ window: { type: 'RANGE', start: '2099-03-01', end: '2099-03-01' } }),
  ],
  [
    'a range across a year end',
    settings({ window: { type: 'RANGE', start: '2098-12-20', end: '2099-01-10' } }),
  ],
  [
    'a leap-day range',
    settings({ window: { type: 'RANGE', start: '2096-02-29', end: '2096-03-01' } }),
  ],
  [
    'an indefinite window with 90 days notice',
    settings({ window: { type: 'INDEFINITE' }, minNoticeMin: 129_600 }),
  ],
  ['a 5-minute slot step', settings({ slotStepMin: 5 })],
  ['a 120-minute slot step', settings({ slotStepMin: 120 })],
  ['daily and weekly limits', settings({ dailyLimit: 1, weeklyLimit: 1 })],
  ['maximum limits', settings({ dailyLimit: 50, weeklyLimit: 250 })],
  ['a weekly limit alone', settings({ weeklyLimit: 3 })],
  ['1 guest', settings({ guests: { allow: true, max: 1 } })],
  ['10 guests', settings({ guests: { allow: true, max: 10 } })],
  ['a redirect link', settings({ redirectUrl: 'https://example.com/thanks?from=scheduler' })],
  ['a fixed time zone', settings({ timeZone: { mode: 'FIXED', zone: 'Asia/Kolkata' } })],
  [
    'a fixed zone east of UTC+12',
    settings({ timeZone: { mode: 'FIXED', zone: 'Pacific/Kiritimati' } }),
  ],
  [
    'every policy set, edge values',
    settings({
      reschedulePolicy: {
        rescheduleMinNoticeMin: 0,
        cancelMinNoticeMin: 43_200,
        maxReschedules: 10,
      },
    }),
  ],
  ['no reminders', settings({ reminders: { offsetsMin: [], invitee: false, owner: false } })],
  [
    'five reminders at the bounds, owner only',
    settings({
      reminders: { offsetsMin: [10_080, 1440, 120, 15, 5], invitee: false, owner: true },
    }),
  ],
  [
    'a follow-up with built-in feedback',
    settings({ followUp: { enabled: true, offsetMin: 0, feedback: { mode: 'BUILTIN' } } }),
  ],
  [
    'a follow-up a week later with an external form',
    settings({
      followUp: {
        enabled: true,
        offsetMin: 10_080,
        feedback: { mode: 'EXTERNAL', url: 'https://forms.example.com/feedback' },
      },
    }),
  ],
  ['a group of 2', settings({ seats: { limit: 2, showAttendees: false } })],
  ['a group of 500 that shows attendees', settings({ seats: { limit: 500, showAttendees: true } })],
  ['approval within 2 hours', settings({ approval: { required: true, expiryHours: 2 } })],
  [
    'a series weekly or biweekly, up to 24 times',
    settings({ recurring: { enabled: true, allowedFreqs: ['BIWEEKLY', 'WEEKLY'], maxCount: 24 } }),
  ],
  ['a waitlist of 1', settings({ waitlist: { enabled: true, maxEntries: 1 } })],
  ['a waitlist of 100, switched off', settings({ waitlist: { enabled: false, maxEntries: 100 } })],
  [
    'repeating switched off, with its choices kept',
    settings({ recurring: { enabled: false, allowedFreqs: ['BIWEEKLY'], maxCount: 2 } }),
  ],
  [
    'a policy with some nulls',
    settings({
      reschedulePolicy: {
        rescheduleMinNoticeMin: 1440,
        cancelMinNoticeMin: null,
        maxReschedules: 0,
      },
    }),
  ],
];
