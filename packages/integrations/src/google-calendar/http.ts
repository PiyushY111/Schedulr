import { z } from 'zod';

import type { ProviderError } from '../errors';
import {
  ProviderAuthError,
  ProviderConflictError,
  ProviderNotFoundError,
  ProviderPermissionError,
  ProviderRateLimitError,
  ProviderRequestError,
  ProviderResponseError,
  ProviderUnavailableError,
} from '../errors';
import type { AccessTokenSource } from '../types';

export const GOOGLE_CALENDAR_BASE = 'https://www.googleapis.com/calendar/v3';

const TIMEOUT_MS = 10_000;
/** 5xx and network errors: two more tries inside the call, then the worker's own retries. */
const TRANSIENT_RETRIES = 2;
const BACKOFF_BASE_MS = 250;
const QUOTA_REASONS = new Set(['rateLimitExceeded', 'userRateLimitExceeded']);

export interface GoogleFetchOptions {
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  /** 0 ≤ random < 1, for jitter. */
  random?: () => number;
  timeoutMs?: number;
}

export interface GoogleRequest<T> {
  auth: AccessTokenSource;
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  path: string;
  query?: Readonly<Record<string, string | undefined>>;
  body?: unknown;
  schema?: z.ZodType<T>;
  /** Named in the error when the body does not match. */
  schemaName?: string;
  base?: string;
}

export type GoogleFetch = <T = undefined>(request: GoogleRequest<T>) => Promise<T>;

const errorBodySchema = z.object({
  error: z
    .object({ errors: z.array(z.object({ reason: z.string().optional() })).optional() })
    .optional(),
});

const retryAfterMs = (response: Response): number | null => {
  const seconds = Number(response.headers.get('Retry-After'));
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : null;
};

async function reasonOf(response: Response): Promise<string | null> {
  try {
    const parsed = errorBodySchema.safeParse(await response.json());
    return parsed.data?.error?.errors?.[0]?.reason ?? null;
  } catch {
    return null;
  }
}

/** Maps a non-2xx, non-401, non-5xx response to the ProviderError family. */
async function errorFor(response: Response): Promise<ProviderError> {
  switch (response.status) {
    case 429:
      return new ProviderRateLimitError(retryAfterMs(response));
    case 403: {
      const reason = await reasonOf(response);
      return reason !== null && QUOTA_REASONS.has(reason)
        ? new ProviderRateLimitError(retryAfterMs(response))
        : new ProviderPermissionError(reason);
    }
    case 404:
    case 410:
      return new ProviderNotFoundError(response.status);
    case 409:
      return new ProviderConflictError();
    default:
      return new ProviderRequestError(response.status);
  }
}

function urlOf(base: string, path: string, query: GoogleRequest<unknown>['query']): string {
  const url = new URL(`${base}${path}`);
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined) url.searchParams.set(key, value);
  }
  return url.toString();
}

/**
 * A typed `fetch` for Google APIs: bearer token (one forced refresh on 401), in-call retries
 * with jitter for 5xx/network errors, a 10 s timeout, error mapping and Zod-validated bodies.
 * Bodies are never logged or put into errors.
 */
export function createGoogleFetch(options: GoogleFetchOptions = {}): GoogleFetch {
  // Resolved per call: test interceptors (MSW) patch the global after this client is created.
  const doFetch: typeof fetch = (input, init) => (options.fetch ?? globalThis.fetch)(input, init);
  const sleep =
    options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const random = options.random ?? Math.random;
  const timeoutMs = options.timeoutMs ?? TIMEOUT_MS;
  const backoff = (attempt: number) => BACKOFF_BASE_MS * 2 ** attempt * (0.5 + random());

  return async function googleFetch<T>(request: GoogleRequest<T>): Promise<T> {
    const { auth, method, path, query, body, schema, schemaName = 'response' } = request;
    const url = urlOf(request.base ?? GOOGLE_CALENDAR_BASE, path, query);
    let token = await auth.getAccessToken();
    let refreshed = false;
    let transient = 0;

    for (;;) {
      let response: Response;
      try {
        response = await doFetch(url, {
          method,
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/json',
            ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        if (transient < TRANSIENT_RETRIES) {
          await sleep(backoff(transient));
          transient += 1;
          continue;
        }
        throw new ProviderUnavailableError({ cause: error });
      }

      if (response.status === 401) {
        if (refreshed) throw new ProviderAuthError();
        refreshed = true;
        token = await auth.forceRefresh();
        continue;
      }
      if (response.status >= 500) {
        if (transient < TRANSIENT_RETRIES) {
          await sleep(backoff(transient));
          transient += 1;
          continue;
        }
        throw new ProviderUnavailableError();
      }
      if (!response.ok) throw await errorFor(response);
      if (response.status === 204 || schema === undefined) return undefined as T;

      const parsed = schema.safeParse(await response.json());
      if (!parsed.success) throw new ProviderResponseError(schemaName);
      return parsed.data;
    }
  };
}
