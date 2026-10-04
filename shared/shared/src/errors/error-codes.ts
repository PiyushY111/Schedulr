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
} as const;

export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

export const ERROR_CODES: readonly ErrorCode[] = Object.values(ErrorCode);

export const isErrorCode = (value: string): value is ErrorCode =>
  (ERROR_CODES as readonly string[]).includes(value);
