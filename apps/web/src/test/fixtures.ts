import type { EventSettings, EventTypeView, Me, PublicProfile } from '@scheduler/shared';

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
};

export const janePublic: PublicProfile = {
  username: 'jane',
  name: 'Jane Doe',
  bio: 'I schedule things.',
  avatarUrl: null,
  timeZone: 'Asia/Kolkata',
};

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
    position: eventTypeCount,
    active: true,
    bookingUrl: `http://localhost:5173/jane/${slug}`,
    createdAt: '2026-09-01T10:00:00.000Z',
    updatedAt: '2026-09-01T10:00:00.000Z',
    ...overrides,
  };
}

export const ok = <T>(data: T) => ({ success: true, data });
