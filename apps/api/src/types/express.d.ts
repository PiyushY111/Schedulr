declare global {
  namespace Express {
    interface Request {
      /** Validated or generated per-request id (see middleware/request-id.ts). */
      requestId: string;
      /** Parsed input from `validate()`; each part is set only when a schema was given. */
      valid: { body?: unknown; query?: unknown; params?: unknown };
    }
  }
}

export {};
