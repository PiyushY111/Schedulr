import type { RateLimitPolicy } from './limiter';

const SECOND_MS = 1_000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;

const policy = (
  name: string,
  limit: number,
  windowMs: number,
  onRedisError: RateLimitPolicy['onRedisError'],
): RateLimitPolicy => ({ name, limit, windowMs, onRedisError });

/**
 * Every request limit (Phase 8 M1). Auth and booking writes fail closed when Redis is down;
 * read-only public GETs and signed-in owner traffic fail open (decision D5). A policy with two
 * keys (e.g. IP and email) is two entries, applied as two middlewares.
 *
 * The failed-login lockout (5 failures per email → 15 min) is separate: modules/auth/lockout.ts.
 */
export const POLICIES = {
  /** Every anonymous prefix (`/public`, `/auth`, `/email`, `/csp-reports`, OAuth callbacks). */
  globalIp: policy('global-ip', 600, MINUTE_MS, 'open'),

  authLoginIp: policy('auth-login-ip', 10, 15 * MINUTE_MS, 'closed'),
  authSignupIp: policy('auth-signup-ip', 5, HOUR_MS, 'closed'),
  /** The sign-up form's bot-check token: read-only, so it fails open (the POST fails closed). */
  authSignupChallengeIp: policy('auth-signup-challenge-ip', 60, 10 * MINUTE_MS, 'open'),
  /** Verify resend, forgot password, change email: per address and per IP. */
  authEmailSendEmail: policy('auth-email-send-email', 3, HOUR_MS, 'closed'),
  authEmailSendIp: policy('auth-email-send-ip', 10, HOUR_MS, 'closed'),
  /** Verify resend is signed in: keyed by user. */
  authEmailSendUser: policy('auth-email-send-user', 3, HOUR_MS, 'closed'),
  /** Emailed-token submissions (verify / reset): a reset costs an argon2 hash. */
  authTokenUseIp: policy('auth-token-use-ip', 20, 15 * MINUTE_MS, 'closed'),
  /**
   * F01: 2FA code submissions (sign-in, step-up, enable). Guessing is also capped per challenge
   * (5) and by the per-email lockout; this bounds one IP across many accounts.
   */
  authTwoFactorIp: policy('auth-two-factor-ip', 20, 15 * MINUTE_MS, 'closed'),
  /** Google sign-in starts: each stores a 10-minute state in Redis. */
  authGoogleStartIp: policy('auth-google-start-ip', 20, 15 * MINUTE_MS, 'closed'),

  publicProfileIp: policy('public-profile-ip', 120, MINUTE_MS, 'open'),
  /** Avatar images: browsers cache them for good, so repeats are rare. */
  publicAvatarIp: policy('public-avatar-ip', 300, MINUTE_MS, 'open'),
  /** The limit comes from PUBLIC_SLOTS_RATE_LIMIT_PER_MIN (Phase 4); 60 by default. */
  publicSlotsIp: policy('public-slots-ip', 60, MINUTE_MS, 'open'),
  /** Soft holds: stops one visitor from holding a whole calendar. */
  publicHoldIp: policy('public-hold-ip', 20, MINUTE_MS, 'closed'),
  publicBookingCreateIp: policy('public-booking-create-ip', 10, 10 * MINUTE_MS, 'closed'),
  publicBookingCreateEvent: policy('public-booking-create-event', 100, HOUR_MS, 'closed'),
  /** Manage page, reschedule, cancel and `.ics`: by token hash and by IP (two counters). */
  publicManageToken: policy('public-manage-token', 30, 10 * MINUTE_MS, 'closed'),
  publicManageIp: policy('public-manage-ip', 30, 10 * MINUTE_MS, 'closed'),

  /** Reminder unsubscribe: open so an outage never blocks an opt-out. */
  emailUnsubscribeIp: policy('email-unsubscribe-ip', 30, 10 * MINUTE_MS, 'open'),
  cspReportsIp: policy('csp-reports-ip', 30, MINUTE_MS, 'open'),
  /**
   * Phase 10 M8: open pixel and click redirects. Generous (mail proxies fetch for many readers
   * from one IP) and open: an outage must never break a link in an email.
   */
  emailTrackingIp: policy('email-tracking-ip', 300, MINUTE_MS, 'open'),
  /**
   * Phase 11 M2: single-use link page, slots and booking, by token hash and by IP. The slot
   * picker reads several months per visit, so the per-token budget is generous.
   */
  publicLinkToken: policy('public-link-token', 120, 10 * MINUTE_MS, 'closed'),
  publicLinkIp: policy('public-link-ip', 120, 10 * MINUTE_MS, 'closed'),
  /** Phase 11 M4: public poll pages and votes, by poll token and by IP. */
  publicPollToken: policy('public-poll-token', 300, 10 * MINUTE_MS, 'closed'),
  publicPollIp: policy('public-poll-ip', 120, 10 * MINUTE_MS, 'closed'),
  /**
   * Phase 11 M6: snippet `/q/:token` pages and bookings, by token and by IP. Generous per IP:
   * a mail provider's link scanner opens every link of a message from one address.
   */
  publicSnippetToken: policy('public-snippet-token', 120, 10 * MINUTE_MS, 'closed'),
  publicSnippetIp: policy('public-snippet-ip', 120, 10 * MINUTE_MS, 'closed'),
  /** Votes and edits per IP: a household or an office votes from one address. */
  publicPollVoteIp: policy('public-poll-vote-ip', 30, 10 * MINUTE_MS, 'closed'),
  /** Phase 10 M3: the built-in feedback page, by token hash and by IP. */
  publicFeedbackToken: policy('public-feedback-token', 10, 10 * MINUTE_MS, 'closed'),
  publicFeedbackIp: policy('public-feedback-ip', 30, 10 * MINUTE_MS, 'closed'),
  /** Phase 12 M2: the owner's approve/decline links (per token, and per IP against guessing). */
  publicApprovalToken: policy('public-approval-token', 10, 10 * MINUTE_MS, 'closed'),
  publicApprovalIp: policy('public-approval-ip', 30, 10 * MINUTE_MS, 'closed'),
  /** Phase 12 M5: QR codes, share images and meta (images are rendered once, then cached). */
  publicShareIp: policy('public-share-ip', 60, MINUTE_MS, 'open'),
  /** Phase 13 M4: the public routing form page, and its submissions (each stores a row). */
  publicRoutingViewIp: policy('public-routing-view-ip', 60, MINUTE_MS, 'open'),
  publicRoutingSubmitIp: policy('public-routing-submit-ip', 10, 10 * MINUTE_MS, 'closed'),
  /** Phase 13 M5: a series' preview checks up to 24 dates (read-only, so it fails open). */
  publicSeriesPreviewIp: policy('public-series-preview-ip', 30, MINUTE_MS, 'open'),
  /** Phase 13 M6: joining a waitlist (a row and an email each); its links like approvals'. */
  publicWaitlistJoinIp: policy('public-waitlist-join-ip', 10, 10 * MINUTE_MS, 'closed'),
  publicWaitlistToken: policy('public-waitlist-token', 10, 10 * MINUTE_MS, 'closed'),
  publicWaitlistIp: policy('public-waitlist-ip', 30, 10 * MINUTE_MS, 'closed'),
  /** Reserved for Phase 9 Google push callbacks (keyed by channel ID). */
  webhooksIn: policy('webhooks-in', 120, MINUTE_MS, 'closed'),

  ownerApiUser: policy('owner-api-user', 1200, MINUTE_MS, 'open'),
  ownerUsernameCheckIp: policy('owner-username-check-ip', 60, MINUTE_MS, 'open'),
  ownerAvatarUser: policy('owner-avatar-user', 10, HOUR_MS, 'open'),
  ownerCalendarConnectUser: policy('owner-calendar-connect-user', 10, HOUR_MS, 'open'),
  /** "Refresh now": each enqueues an import per calendar. */
  ownerCalendarRefreshUser: policy('owner-calendar-refresh-user', 2, MINUTE_MS, 'open'),
  /** Phase 10 M2: the template editor's live preview (debounced, but it renders a whole email). */
  ownerTemplatePreviewUser: policy('owner-template-preview-user', 60, MINUTE_MS, 'open'),
  /** Phase 10 M3: "Resend confirmation" sends real mail; keyed by booking. */
  ownerResendBooking: policy('owner-resend-booking', 3, HOUR_MS, 'closed'),
  /** Phase 10 M4: "Send test" pushes to every device of the owner. */
  ownerPushTestUser: policy('owner-push-test-user', 5, MINUTE_MS, 'open'),
  /** Phase 10 M6: the message log's "Send test" sends real mail. */
  ownerEmailTestSendUser: policy('owner-email-test-send-user', 10, HOUR_MS, 'closed'),
  /** Phase 10 M6: "Resend" from the message log. */
  ownerEmailResendUser: policy('owner-email-resend-user', 30, HOUR_MS, 'closed'),
  /** Phase 10 M9: "Re-check" a sending domain (each runs every DNS check), per domain. */
  ownerDomainRecheckUser: policy('owner-domain-recheck-user', 1, MINUTE_MS, 'closed'),
  /** Phase 10 M9: DKIM rotations generate RSA keys. */
  ownerDkimRotateUser: policy('owner-dkim-rotate-user', 5, HOUR_MS, 'closed'),
  /** Phase 13 M0: co-host invites and resends send real mail. */
  ownerTeamInviteUser: policy('owner-team-invite-user', 20, HOUR_MS, 'closed'),
  /** Phase 10 M9: the hosted MTA-STS policy (senders cache it for a week). */
  mtaStsPolicyIp: policy('mta-sts-policy-ip', 60, MINUTE_MS, 'open'),
} as const satisfies Record<string, RateLimitPolicy>;

export type PolicyName = keyof typeof POLICIES;

/** GET of a write-protected resource: same counter and limit, but fails open (D5). */
export const readOnly = (base: RateLimitPolicy): RateLimitPolicy => ({
  ...base,
  onRedisError: 'open',
});
