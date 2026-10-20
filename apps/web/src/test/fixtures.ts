import type {
  CalendarConnectionView,
  CalendarView,
  EventSettings,
  EventTypeView,
  IntegrationsView,
  Me,
  PublicEventPage,
  PublicProfile,
  PublicProfilePage,
} from '@scheduler/shared';

/** Where the app's client sends requests in tests (jsdom origin + VITE_API_URL). */
export const API = `${window.location.origin}/api/v1`;

export const owner: Me = {
  id: '0b1c8a1e-3f7e-4c1a-9b7a-2a4f8f7b9c10',
  email: 'jane@example.com',
  emailVerified: true,
  name: 'Jane Doe',
  username: 'jane',
  bio: 'I schedule things.',
  avatarUrl: null,
  timeZone: 'Asia/Kolkata',
  locale: 'en',
  weekStart: 'MONDAY',
  timeFormat: 'H24',
  hasPassword: true,
  googleLinked: false,
  twoFactorEnabled: false,
  // Later than any test clock: the account is never a week old, so the 2FA nudge stays out of
  // unrelated tests (the nudge tests set their own date).
  createdAt: '2099-01-01T00:00:00.000Z',
  isAdmin: true,
  role: 'OWNER',
};

/** Phase 13: a co-host of `owner` (no public page, no owner settings). */
export const coHost: Me = {
  ...owner,
  id: '5d2e9b2f-4a8f-4d2b-8c8b-3b5a9a8c0d21',
  email: 'sam@example.com',
  name: 'Sam Lee',
  username: 'sam-x7k2',
  bio: null,
  isAdmin: false,
  role: 'CO_HOST',
};

export const janePublic: PublicProfile = {
  username: 'jane',
  name: 'Jane Doe',
  bio: 'I schedule things.',
  avatarUrl: null,
  timeZone: 'Asia/Kolkata',
};

/** `GET /public/jane`: the profile with its public event types. */
export const janeProfilePage: PublicProfilePage = {
  ...janePublic,
  events: [
    {
      slug: 'intro',
      title: 'Intro call',
      description: 'A first chat.',
      durations: [30, 60],
      defaultDuration: 30,
      color: '#2563eb',
      locationKinds: ['google_meet'],
    },
    {
      slug: 'deep-dive',
      title: 'Deep dive',
      description: null,
      durations: [90],
      defaultDuration: 90,
      color: '#16a34a',
      locationKinds: ['in_person', 'phone_invitee_calls'],
    },
  ],
  vacation: null,
};

/** `GET /public/jane/intro`: what the booking page needs. */
export function publicEventFixture(
  overrides: Partial<PublicEventPage['event']> = {},
): PublicEventPage {
  const [intro] = janeProfilePage.events;
  if (!intro) throw new Error('fixture');
  return {
    host: janePublic,
    vacation: null,
    event: {
      ...intro,
      questions: [],
      allowGuests: false,
      maxGuests: 0,
      timeZone: { mode: 'INVITEE' },
      minNoticeMin: 240,
      window: { type: 'ROLLING', days: 60, businessDays: false },
      redirectUrl: null,
      seats: null,
      requiresApproval: false,
      recurring: { enabled: false, allowedFreqs: ['WEEKLY'], maxCount: 6 },
      waitlist: false,
      ...overrides,
    },
  };
}

export const failure = (code: string, message = code, details?: unknown) => ({
  success: false,
  error: { code, message, requestId: 'req-test', ...(details === undefined ? {} : { details }) },
});

export const defaultSettings: EventSettings = {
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

let eventTypeCount = 0;

/** An event type as the API returns it; ids and slugs are unique per call. */
export function eventTypeFixture(overrides: Partial<EventTypeView> = {}): EventTypeView {
  eventTypeCount += 1;
  const n = String(eventTypeCount).padStart(12, '0');
  const slug = overrides.slug ?? `meeting-${String(eventTypeCount)}`;
  return {
    id: `00000000-0000-4000-8000-${n}`,
    slug,
    title: `Meeting ${String(eventTypeCount)}`,
    description: null,
    durations: [30],
    defaultDuration: 30,
    kind: 'ONE_ON_ONE',
    visibility: 'PUBLIC',
    color: '#2563eb',
    locations: [],
    position: eventTypeCount,
    active: true,
    bookingUrl: `http://localhost:5173/jane/${slug}`,
    createdAt: '2026-09-01T10:00:00.000Z',
    updatedAt: '2026-09-01T10:00:00.000Z',
    ...overrides,
  };
}

export const ok = <T>(data: T) => ({ success: true, data });

/** No Google connection yet (connecting is possible). */
export const noIntegrations: IntegrationsView = {
  available: true,
  connections: [],
  destinationCalendarId: null,
  settings: { googleSendsInvites: false },
  meetReady: false,
};

export function calendarFixture(overrides: Partial<CalendarView> = {}): CalendarView {
  return {
    id: '44444444-4444-4444-8444-444444444444',
    name: 'jane@gmail.com',
    color: '#9fe1e7',
    timeZone: 'Europe/London',
    isPrimary: true,
    accessRole: 'owner',
    writable: true,
    checkConflicts: true,
    isDestination: true,
    ignoreFree: true,
    ignoreAllDay: false,
    ignoreDeclined: true,
    lastSyncedAt: '2026-10-05T08:55:00.000Z',
    syncError: null,
    ...overrides,
  };
}

export function connectionFixture(
  overrides: Partial<CalendarConnectionView> = {},
): CalendarConnectionView {
  return {
    id: '55555555-5555-4555-8555-555555555555',
    provider: 'GOOGLE',
    email: 'jane@gmail.com',
    status: 'ACTIVE',
    lastError: null,
    calendars: [calendarFixture()],
    ...overrides,
  };
}
