import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';

import {
  DEFAULT_DIGEST_SETTINGS,
  DEFAULT_EMAIL_TRACKING,
  DEFAULT_NOTIFICATION_CHANNELS,
} from '@scheduler/shared';

import { API, failure, janeProfilePage, janePublic, noIntegrations, owner } from './fixtures.ts';

/** Signed-in owner, setup done, Google off. Tests override with `server.use(...)`. */
export const defaultHandlers = [
  http.get(`${API}/auth/me`, () => HttpResponse.json({ success: true, data: { me: owner } })),
  http.get(`${API}/auth/setup-status`, () =>
    HttpResponse.json({ success: true, data: { signupOpen: true, googleEnabled: false } }),
  ),
  // Multi-user: sign-up bot protection off unless a test turns it on.
  http.get(`${API}/auth/signup/challenge`, () =>
    HttpResponse.json({ success: true, data: { botCheck: null } }),
  ),
  http.get(`${API}/auth/csrf`, () =>
    HttpResponse.json(
      { success: true, data: { token: 'csrf-anon' } },
      { headers: { 'X-CSRF-Token': 'csrf-anon' } },
    ),
  ),
  // F01: two-factor sign-in is off unless a test turns it on.
  http.get(`${API}/auth/2fa`, () =>
    HttpResponse.json({
      success: true,
      data: { enabled: false, enabledAt: null, recoveryCodesLeft: 0 },
    }),
  ),
  http.get(`${API}/health`, () => HttpResponse.json({ status: 'ok', uptime: 1 })),
  http.get(`${API}/integrations`, () => HttpResponse.json({ success: true, data: noIntegrations })),
  // Phase 9 M8: the vacation card on the dashboard and Availability page.
  http.get(`${API}/vacations`, () => HttpResponse.json({ success: true, data: [] })),
  // Phase 9 M9: the dashboard's today widget and quick toggles.
  http.get(`${API}/calendar/today`, () =>
    HttpResponse.json({
      success: true,
      data: {
        date: '2026-10-06',
        timeZone: 'Asia/Kolkata',
        pausedAt: null,
        items: [],
        nextMeeting: null,
      },
    }),
  ),
  http.get(`${API}/schedules`, () => HttpResponse.json({ success: true, data: [] })),
  http.get(`${API}/public/users/:username`, ({ params }) =>
    params.username === 'jane'
      ? HttpResponse.json({ success: true, data: janePublic })
      : HttpResponse.json(failure('NOT_FOUND', 'Profile not found'), { status: 404 }),
  ),
  http.get(`${API}/public/:username`, ({ params }) =>
    params.username === 'jane'
      ? HttpResponse.json({ success: true, data: janeProfilePage })
      : HttpResponse.json(failure('NOT_FOUND', 'Profile not found'), { status: 404 }),
  ),
  // Phase 10 M7: the owner layout's banner for open critical email alerts (none by default).
  http.get(`${API}/email/alerts`, () => HttpResponse.json({ success: true, data: [] })),
  // Phase 10 M5: Settings → Notifications (nothing saved yet: the defaults).
  http.get(`${API}/notification-preferences`, () =>
    HttpResponse.json({
      success: true,
      data: {
        channels: DEFAULT_NOTIFICATION_CHANNELS,
        ...DEFAULT_DIGEST_SETTINGS,
        emailTracking: DEFAULT_EMAIL_TRACKING,
        trackingAvailable: false,
        timeZone: 'Asia/Kolkata',
      },
    }),
  ),
  // Unknown events 404; tests serve the ones they use with `server.use(...)`.
  http.get(`${API}/public/:username/:eventSlug`, () =>
    HttpResponse.json(failure('NOT_FOUND', 'Event not found'), { status: 404 }),
  ),
  // Phase 11 M4: the Links page lists polls.
  http.get(`${API}/polls`, () => HttpResponse.json({ success: true, data: [] })),
];

export const server = setupServer(...defaultHandlers);

/** The anonymous user: `/auth/me` answers 401. */
export const signedOut = () =>
  http.get(`${API}/auth/me`, () =>
    HttpResponse.json(failure('UNAUTHORIZED', 'Authentication required'), { status: 401 }),
  );
