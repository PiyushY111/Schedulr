/** Machine-readable error codes shared by the API and the web client. Later phases add codes here, once each. */
export const ErrorCode = {
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  UNAUTHORIZED: 'UNAUTHORIZED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  RATE_LIMITED: 'RATE_LIMITED',
  SERVICE_UNAVAILABLE: 'SERVICE_UNAVAILABLE',
  INTERNAL: 'INTERNAL',

  // Phase 2 — owner account
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  ACCOUNT_LOCKED: 'ACCOUNT_LOCKED',
  OWNER_EXISTS: 'OWNER_EXISTS',
  /** Multi-user (2026-10-16): the operator set SIGNUP_MODE=closed. */
  SIGNUP_CLOSED: 'SIGNUP_CLOSED',
  /** 409: cancel upcoming bookings before deleting the account (invitees must hear about it). */
  ACCOUNT_HAS_UPCOMING_BOOKINGS: 'ACCOUNT_HAS_UPCOMING_BOOKINGS',
  /** Expired, used or unknown token — deliberately never says which. */
  TOKEN_INVALID: 'TOKEN_INVALID',
  CSRF_INVALID: 'CSRF_INVALID',
  EMAIL_TAKEN: 'EMAIL_TAKEN',
  USERNAME_TAKEN: 'USERNAME_TAKEN',
  GOOGLE_NOT_LINKED: 'GOOGLE_NOT_LINKED',
  /** A Google Meet location needs an ACTIVE calendar connection with a destination calendar. */
  GOOGLE_NOT_CONNECTED: 'GOOGLE_NOT_CONNECTED',
  /** 409: another active booking has the time (Phase 6). */
  SLOT_TAKEN: 'SLOT_TAKEN',
  /** 409: someone else is booking this time right now (soft hold, Phase 6 M3). */
  SLOT_HELD: 'SLOT_HELD',
  /** 409: the time is outside the event's hours, notice, window or step (Phase 6 M4). */
  SLOT_UNAVAILABLE: 'SLOT_UNAVAILABLE',
  /** 409: the day or week already has the event's maximum bookings. */
  BOOKING_LIMIT_REACHED: 'BOOKING_LIMIT_REACHED',
  /** 422: the Idempotency-Key was used before with a different request body. */
  IDEMPOTENCY_KEY_REUSED: 'IDEMPOTENCY_KEY_REUSED',
  /** 409: the event's reschedule/cancel policy forbids this (details.rule, Phase 6 M7). */
  POLICY_VIOLATION: 'POLICY_VIOLATION',
  GOOGLE_ALREADY_LINKED: 'GOOGLE_ALREADY_LINKED',
  /** Unlinking Google would leave the account without any way to sign in. */
  PASSWORD_REQUIRED: 'PASSWORD_REQUIRED',
  UNSUPPORTED_MEDIA: 'UNSUPPORTED_MEDIA',

  // Phase 3 — event types and availability
  SLUG_TAKEN: 'SLUG_TAKEN',
  ORDER_MISMATCH: 'ORDER_MISMATCH',
  SCHEDULE_IS_DEFAULT: 'SCHEDULE_IS_DEFAULT',

  // Phase 8 — hardening
  /** 403: a sensitive change needs the owner to prove identity again (password or Google). */
  REAUTH_REQUIRED: 'REAUTH_REQUIRED',

  // F01 — two-factor sign-in
  /** 401: the authenticator or recovery code is wrong (or was already used). */
  TWO_FACTOR_INVALID: 'TWO_FACTOR_INVALID',
  /** 401: the sign-in challenge is gone (expired, finished, or too many wrong codes). */
  TWO_FACTOR_CHALLENGE_EXPIRED: 'TWO_FACTOR_CHALLENGE_EXPIRED',
  /** 403: the account has 2FA, so a sensitive change needs a fresh code (step-up). */
  STEP_UP_REQUIRED: 'STEP_UP_REQUIRED',
  /** 409: 2FA is already on (setup / enable). */
  TWO_FACTOR_ALREADY_ENABLED: 'TWO_FACTOR_ALREADY_ENABLED',
  /** 409: 2FA is off (step-up, regenerate, disable). */
  TWO_FACTOR_NOT_ENABLED: 'TWO_FACTOR_NOT_ENABLED',
  /** 409: enabling without a setup in progress (it lasts 10 minutes). */
  TWO_FACTOR_SETUP_EXPIRED: 'TWO_FACTOR_SETUP_EXPIRED',

  // Phase 11 — special links and polls (410: the link or poll is gone for good)
  /** 410: the single-use link already made its booking. */
  LINK_USED: 'LINK_USED',
  /** 410: the link's expiry passed. */
  LINK_EXPIRED: 'LINK_EXPIRED',
  /** 410: the owner revoked the link. */
  LINK_REVOKED: 'LINK_REVOKED',
  /** 410: voting ended (deadline passed or the owner closed it). */
  POLL_CLOSED: 'POLL_CLOSED',
  /** 410: a time was chosen; the poll is now a booking. */
  POLL_FINALIZED: 'POLL_FINALIZED',
  /** 410: a shared-availability link failed its signature, expired, or was revoked. */
  SNIPPET_INVALID: 'SNIPPET_INVALID',

  // Phase 12 — group events, approvals and embeds
  /** 409: every seat of the group session is taken (details.alternatives: times with seats). */
  SEATS_FULL: 'SEATS_FULL',
  /** 410: the booking request expired before the owner answered it (M2). */
  APPROVAL_EXPIRED: 'APPROVAL_EXPIRED',
  /** 410: a signed approve/decline link failed its check or was already used (M2). */
  LINK_INVALID: 'LINK_INVALID',

  // Phase 13 — co-hosts
  /** 410: a co-host invite is unknown, used, revoked or expired (deliberately never says which). */
  INVITE_INVALID: 'INVITE_INVALID',
  /** 409: this email already has an open invite from the owner (resend it instead). */
  INVITE_PENDING: 'INVITE_PENDING',
  /** 403: the Google account's email is not the address the invite was sent to. */
  INVITE_EMAIL_MISMATCH: 'INVITE_EMAIL_MISMATCH',
  /** 409: accepting an invite needs a signed-out browser ("log out first"). */
  ALREADY_SIGNED_IN: 'ALREADY_SIGNED_IN',
  /** 409: remove your co-hosts before deleting your account. */
  ACCOUNT_HAS_TEAM_MEMBERS: 'ACCOUNT_HAS_TEAM_MEMBERS',
  /** 409: a routing form field is still used by rules (details.rules, details.fallback). */
  FIELD_IN_USE: 'FIELD_IN_USE',
  /** 409: a date of a recurring series is not free; nothing was booked (details.conflicts). */
  SERIES_CONFLICT: 'SERIES_CONFLICT',
  /** 410: a waitlist offer's claim window passed (or it was claimed, withdrawn or removed). */
  OFFER_EXPIRED: 'OFFER_EXPIRED',
  /** 409: this time's waitlist has as many people as the event allows. */
  WAITLIST_FULL: 'WAITLIST_FULL',
} as const;

export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

export const ERROR_CODES: readonly ErrorCode[] = Object.values(ErrorCode);

export const isErrorCode = (value: string): value is ErrorCode =>
  (ERROR_CODES as readonly string[]).includes(value);
