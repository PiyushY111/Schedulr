import { ErrorCode } from '@scheduler/shared';

export interface AppErrorOptions {
  details?: unknown;
  cause?: unknown;
  /** Send `message` and `details` to the client. Defaults to true for 4xx, false for 5xx. */
  expose?: boolean;
  /** Response headers to send with the error, e.g. `Retry-After`. */
  headers?: Readonly<Record<string, string>>;
}

/** An error with a stable code and HTTP status; rendered by middleware/error-handler.ts. */
export class AppError extends Error {
  readonly details: unknown;
  readonly expose: boolean;
  readonly headers: Readonly<Record<string, string>>;

  constructor(
    readonly code: ErrorCode,
    readonly status: number,
    message: string,
    { details, cause, expose = status < 500, headers = {} }: AppErrorOptions = {},
  ) {
    super(message, { cause });
    this.name = new.target.name;
    this.details = details;
    this.expose = expose;
    this.headers = headers;
  }
}

export class ValidationError extends AppError {
  constructor(message: string, options?: AppErrorOptions) {
    super(ErrorCode.VALIDATION_FAILED, 400, message, options);
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Authentication required', options?: AppErrorOptions) {
    super(ErrorCode.UNAUTHORIZED, 401, message, options);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'Not allowed', options?: AppErrorOptions) {
    super(ErrorCode.FORBIDDEN, 403, message, options);
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Not found', options?: AppErrorOptions) {
    super(ErrorCode.NOT_FOUND, 404, message, options);
  }
}

export class ConflictError extends AppError {
  constructor(message: string, options?: AppErrorOptions) {
    super(ErrorCode.CONFLICT, 409, message, options);
  }
}

/** The 410 codes (Phase 11 links and polls, Phase 13 invites): gone for good, no retry will help. */
export type GoneCode =
  | typeof ErrorCode.LINK_USED
  | typeof ErrorCode.LINK_EXPIRED
  | typeof ErrorCode.LINK_REVOKED
  | typeof ErrorCode.POLL_CLOSED
  | typeof ErrorCode.POLL_FINALIZED
  | typeof ErrorCode.SNIPPET_INVALID
  | typeof ErrorCode.INVITE_INVALID;

export class GoneError extends AppError {
  constructor(code: GoneCode, message: string, options?: AppErrorOptions) {
    super(code, 410, message, options);
  }
}

export class RateLimitError extends AppError {
  constructor(message = 'Too many requests', options?: AppErrorOptions) {
    super(ErrorCode.RATE_LIMITED, 429, message, options);
  }
}

export class ServiceUnavailableError extends AppError {
  constructor(message = 'Service unavailable', options?: AppErrorOptions) {
    super(ErrorCode.SERVICE_UNAVAILABLE, 503, message, options);
  }
}

/**
 * A 400 for one body (or query) field, shaped like the validate middleware's details, for rules the shared
 * schema cannot check (they need stored data or the owner's clock).
 */
export function fieldError(
  path: readonly (string | number)[],
  message: string,
  part: 'body' | 'query' = 'body',
): ValidationError {
  const field = String(path[0]);
  return new ValidationError('Invalid request', {
    details: {
      [part]: { formErrors: [], fieldErrors: { [field]: [message] }, issues: [{ path, message }] },
    },
  });
}
