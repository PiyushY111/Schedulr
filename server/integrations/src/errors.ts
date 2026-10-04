/**
 * Everything a provider call can fail with. `retryable` tells the worker whether BullMQ should
 * try again; messages never contain tokens or response bodies.
 */
export class ProviderError extends Error {
  readonly retryable: boolean;

  constructor(message: string, { retryable, cause }: { retryable: boolean; cause?: unknown }) {
    super(message, { cause });
    this.name = new.target.name;
    this.retryable = retryable;
  }
}

/** Still 401 after a forced token refresh. */
export class ProviderAuthError extends ProviderError {
  constructor(options: { cause?: unknown } = {}) {
    super('The provider rejected the access token', { retryable: false, ...options });
  }
}

/** The refresh token is revoked or expired (`invalid_grant`): the owner must reconnect. */
export class ProviderReauthRequiredError extends ProviderError {
  constructor(options: { cause?: unknown } = {}) {
    super('The calendar connection must be reconnected', { retryable: false, ...options });
  }
}

/**
 * Google OAuth isn't configured here (credentials or redirect URI missing). A setup problem, not
 * the owner's: connections keep their status and work again once the env is fixed.
 */
export class ProviderNotConfiguredError extends ProviderError {
  constructor() {
    super('Google OAuth is not configured on this server', { retryable: false });
  }
}

export class ProviderRateLimitError extends ProviderError {
  /** From `Retry-After`, when Google sent one. */
  readonly retryAfterMs: number | null;

  constructor(retryAfterMs: number | null) {
    super('The provider rate limit was reached', { retryable: true });
    this.retryAfterMs = retryAfterMs;
  }
}

/** 403 that is not a quota: missing scope, no access to the calendar, … */
export class ProviderPermissionError extends ProviderError {
  readonly reason: string | null;

  constructor(reason: string | null) {
    super(`The provider refused access${reason ? ` (${reason})` : ''}`, { retryable: false });
    this.reason = reason;
  }
}

/** 404 / 410. */
export class ProviderNotFoundError extends ProviderError {
  readonly status: 404 | 410;

  constructor(status: 404 | 410 = 404) {
    super('Not found at the provider', { retryable: false });
    this.status = status;
  }
}

/**
 * Phase 9: Google rejected an incremental sync token (410 Gone on `events.list?syncToken=`). The
 * client must drop its state and run a full sync without a token.
 */
export class ProviderSyncTokenExpiredError extends ProviderError {
  constructor() {
    super('The provider rejected the sync token', { retryable: false });
  }
}

/** 409: an event with that id already exists. */
export class ProviderConflictError extends ProviderError {
  constructor() {
    super('The provider reported a conflict', { retryable: false });
  }
}

/** Another 4xx: our request was wrong. */
export class ProviderRequestError extends ProviderError {
  readonly status: number;

  constructor(status: number) {
    super(`The provider rejected the request (${String(status)})`, { retryable: false });
    this.status = status;
  }
}

/** The response did not match the schema we read it with. */
export class ProviderResponseError extends ProviderError {
  constructor(schemaName: string) {
    super(`Unexpected provider response (${schemaName})`, { retryable: true });
  }
}

/** 5xx, timeouts and network errors after the in-call retries. */
export class ProviderUnavailableError extends ProviderError {
  constructor(options: { cause?: unknown } = {}) {
    super('The provider is unavailable', { retryable: true, ...options });
  }
}
