/**
 * The only routes under /api/v1 an anonymous caller may reach. Exact "METHOD /path" entries:
 * a new public route must be added here deliberately; anything else must answer 401.
 */
export const PUBLIC_ROUTES = new Set([
  'GET /meta',
  'GET /auth/csrf',
  'GET /auth/setup-status',
  // Multi-user: the sign-up form's bot check (form token + Turnstile site key).
  'GET /auth/signup/challenge',
  'POST /auth/signup',
  'POST /auth/login',
  'POST /auth/logout',
  // Emailed-token flows: the token is the credential (M5).
  'POST /auth/verify-email',
  'POST /auth/password/forgot',
  'POST /auth/password/reset',
  // Phase 13 M0: the co-host invite page and acceptance (the token is the credential).
  'GET /auth/invites/:token',
  'POST /auth/invites/:token/accept',
  // Google sign-in (M6): the single-use state + state cookie protect the callback.
  'GET /auth/google/start',
  'GET /auth/google/callback',
  // F01: the code step of a sign-in; the 5-minute challenge cookie is the credential.
  'POST /auth/2fa/verify',
  // Phase 13 M4: a routing form's fields (never its rules), and submitting answers.
  'GET /public/routing/:username/:formSlug',
  'POST /public/routing/:username/:formSlug',
  // Public profile (M8): public fields only, via toPublicProfile.
  'GET /public/users/:username',
  // Avatars: stored, re-encoded images only; the id is random and checked; rate limited per IP.
  'GET /public/avatars/:userId/:file',
  // Public slots (Phase 4 M4): computed from public event settings, rate limited per IP.
  'GET /public/:username/:eventSlug/slots',
  // Public booking pages (Phase 6 M2): allow-listed fields only, rate limited per IP.
  'GET /public/:username',
  // Soft holds (Phase 6 M3): scoped to an anonymous booking session, rate limited per IP.
  'POST /public/holds',
  // Booking (Phase 6 M4): anyone may book; Idempotency-Key and a per-IP limit guard it.
  'POST /public/bookings/:username/:eventSlug',
  // Phase 13 M5: which dates of a series are free (read-only), rate limited per IP.
  'POST /public/series/:username/:eventSlug/preview',
  // Phase 13 M6: joining a waitlist (bot check, per-IP limit); its leave and claim links carry
  // the token in the path (reads never change anything).
  'POST /public/waitlist/:username/:eventSlug',
  'GET /public/waitlist/leave/:token',
  'POST /public/waitlist/leave/:token',
  'GET /public/w/:token',
  // The invitee's calendar file (M6): the ICS token in the query is the credential.
  'GET /public/bookings/:uid/ics',
  // The invitee's manage link (M7): the token in the path is the credential.
  'GET /public/manage/:token',
  'POST /public/manage/:token/reschedule',
  'POST /public/manage/:token/cancel',
  // Phase 13 M5: cancel one date of the series, or every later one (same token as above).
  'POST /public/manage/:token/series/cancel',
  // Reschedule slots (Phase 11): the manage token is the credential; works for hidden events.
  'GET /public/manage/:token/slots',
  'DELETE /public/holds/:holdId',
  'GET /public/:username/:eventSlug',
  // Phase 12: first names of a group session's attendees, only for events that show them.
  'GET /public/:username/:eventSlug/attendees',
  // Phase 12 M2: the owner's one-click approve/decline links. The token is the credential; GET
  // only reads, POST needs the web origin; limited per token and per IP.
  'GET /public/approvals/:token',
  // Phase 12 M5: share assets — QR codes, link-preview images, meta (public, live events only;
  // secret events are never described); rate limited per IP.
  'GET /public/:username/:eventSlug/qr.svg',
  'GET /public/:username/:eventSlug/qr.png',
  'GET /public/:username/:eventSlug/og.png',
  'GET /public/:username/og.png',
  'GET /public/:username/:eventSlug/meta.json',
  'GET /public/:username/meta.json',
  'POST /public/approvals/:token',
  // Reminder unsubscribe (Phase 7 M6): the HMAC token is the credential; RFC 8058 one-click
  // POSTs come from mail providers without cookies, so no CSRF; rate limited per IP.
  'GET /email/unsubscribe/:token',
  'POST /email/unsubscribe/:token',
  // Open/click tracking (Phase 10 M8): the HMAC token names a stored link (no open redirect);
  // the pixel always answers the same GIF; rate limited per IP.
  'GET /email/t/o/:token.gif',
  'GET /email/t/c/:token',
  // Google Calendar connect (Phase 5 M3): single-use state bound to the signed-in owner.
  'GET /integrations/google/callback',
  // CSP violation reports (Phase 8 M0): browsers send them without cookies; rate limited per IP.
  'POST /csp-reports',
  // The follow-up's feedback page (Phase 10 M3): the FEEDBACK token in the path is the credential.
  'GET /public/feedback/:token',
  'POST /public/feedback/:token',
  // "Pick a new time" prefill (Phase 10 M3): the RESCHEDULE_REQUEST token is the credential.
  'GET /public/reschedule-requests/:token',
  // Single-use links (Phase 11 M2): the link token is the credential (in the path for reads,
  // in the body for the booking); limited per token and per IP.
  'GET /public/links/:token',
  // Shared-availability snippets (Phase 11 M6): the HMAC-signed token is the credential; the
  // page is read-only. Snippet bookings share `POST /public/bookings` (token in the body).
  'GET /public/q/:token',
  'GET /public/links/:token/slots',
  'POST /public/bookings',
  // Polls (Phase 11 M4): the poll token (and a voter's edit token) are the credentials;
  // votes carry the bot checks; limited per token and per IP.
  'GET /public/polls/:token',
  'POST /public/polls/:token/votes',
  'GET /public/polls/:token/votes/:editToken',
  'PUT /public/polls/:token/votes/:editToken',
]);
