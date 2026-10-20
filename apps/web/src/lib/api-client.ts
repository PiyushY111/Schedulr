import { apiFailureSchema } from '@scheduler/shared';
import type { ApiMeta } from '@scheduler/shared';

import { env } from './env.ts';

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly requestId?: string | undefined;
  readonly details?: unknown;
  /** From `Retry-After` (e.g. 429 ACCOUNT_LOCKED / RATE_LIMITED). */
  readonly retryAfterSec?: number | undefined;

  constructor(opts: {
    message: string;
    code: string;
    status: number;
    requestId?: string | undefined;
    details?: unknown;
    retryAfterSec?: number | undefined;
  }) {
    super(opts.message);
    this.name = 'ApiError';
    this.code = opts.code;
    this.status = opts.status;
    this.requestId = opts.requestId;
    this.details = opts.details;
    this.retryAfterSec = opts.retryAfterSec;
  }
}

const CSRF_HEADER = 'X-CSRF-Token';
const REAUTH_REQUIRED = 'REAUTH_REQUIRED';
/** F01: the account has 2FA, so the proof is a code from the authenticator app. */
const STEP_UP_REQUIRED = 'STEP_UP_REQUIRED';

export type ReauthReason = typeof REAUTH_REQUIRED | typeof STEP_UP_REQUIRED;
const isReauthReason = (code: string): code is ReauthReason =>
  code === REAUTH_REQUIRED || code === STEP_UP_REQUIRED;

/**
 * Phase 8 M3: asks the owner to prove identity again (the re-auth dialog): a password or Google,
 * or with 2FA on a code (F01). Resolves true once a fresh session exists, false if they cancelled.
 */
export type ReauthHandler = (reason: ReauthReason) => Promise<boolean>;
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

const retryAfterOf = (response: Response) => {
  const seconds = Number(response.headers.get('Retry-After'));
  return Number.isFinite(seconds) && seconds > 0 ? seconds : undefined;
};

export interface RequestOptions {
  signal?: AbortSignal | undefined;
  headers?: Record<string, string> | undefined;
  query?: Record<string, string | number | boolean | undefined | null> | undefined;
}

interface SendOptions extends RequestOptions {
  body?: unknown;
  /** Return `{ data, meta }` instead of just `data`. */
  withMeta?: boolean;
}

export interface WithMeta<T> {
  data: T;
  meta: ApiMeta;
}

/**
 * Fetch wrapper for the API envelope. CSRF (M1 signed double-submit) is handled here:
 * the token is fetched once before the first unsafe request, replaced whenever a response
 * re-issues it (login / signup / logout / reset), and refreshed once on 403 CSRF_INVALID.
 */
export class ApiClient {
  private readonly baseUrl: string;
  private csrfToken: string | undefined;
  private csrfRequest: Promise<string> | undefined;
  private reauthHandler: ReauthHandler | undefined;

  constructor(baseUrl: string = env.VITE_API_URL) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  private buildUrl(path: string, query?: RequestOptions['query']): string {
    const cleanPath = path.startsWith('/') ? path : `/${path}`;
    const base = this.baseUrl.startsWith('http')
      ? this.baseUrl
      : `${typeof window !== 'undefined' ? window.location.origin : 'http://localhost:5173'}${this.baseUrl}`;
    const url = new URL(`${base}${cleanPath}`);
    if (query) {
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined && value !== null) {
          url.searchParams.set(key, String(value));
        }
      }
    }
    return url.toString();
  }

  /** Registered by the re-auth dialog; undefined unregisters (REAUTH_REQUIRED then just rejects). */
  setReauthHandler(handler: ReauthHandler | undefined): void {
    this.reauthHandler = handler;
  }

  /** Forget the token (tests; the next unsafe request fetches a fresh one). */
  resetCsrf(): void {
    this.csrfToken = undefined;
    this.csrfRequest = undefined;
  }

  private csrf(): Promise<string> {
    if (this.csrfToken !== undefined) return Promise.resolve(this.csrfToken);
    this.csrfRequest ??= this.send<{ token: string }>('GET', '/auth/csrf', {})
      .then(({ token }) => {
        this.csrfToken = token;
        return token;
      })
      .finally(() => {
        this.csrfRequest = undefined;
      });
    return this.csrfRequest;
  }

  /**
   * A sensitive change answered REAUTH_REQUIRED (or STEP_UP_REQUIRED): the server rejected it
   * before doing anything, so after the owner proves identity the same request is retried, once.
   */
  private async request<T>(method: string, path: string, options: SendOptions = {}): Promise<T> {
    try {
      return await this.requestWithCsrf<T>(method, path, options);
    } catch (error) {
      if (!(error instanceof ApiError) || !isReauthReason(error.code)) throw error;
      const handler = this.reauthHandler;
      if (handler === undefined) throw error;
      if (!(await handler(error.code))) {
        throw new ApiError({
          message: 'Confirm it is you to make this change.',
          code: error.code,
          status: error.status,
          requestId: error.requestId,
        });
      }
      return this.requestWithCsrf<T>(method, path, options);
    }
  }

  private async requestWithCsrf<T>(
    method: string,
    path: string,
    options: SendOptions = {},
  ): Promise<T> {
    if (SAFE_METHODS.has(method)) return this.send<T>(method, path, options);
    try {
      return await this.send<T>(method, path, options, await this.csrf());
    } catch (error) {
      if (!(error instanceof ApiError) || error.code !== 'CSRF_INVALID') throw error;
      // The session changed under us (e.g. revoked elsewhere): one fresh token, one retry.
      this.resetCsrf();
      return this.send<T>(method, path, options, await this.csrf());
    }
  }

  private async send<T>(
    method: string,
    path: string,
    options: SendOptions,
    csrfToken?: string,
  ): Promise<T> {
    const { signal, headers = {}, query, body } = options;
    const url = this.buildUrl(path, query);
    // A file (e.g. an avatar) goes as-is with its own type; everything else as JSON.
    const isFile = body instanceof Blob;

    const init: RequestInit = {
      method,
      credentials: 'include',
      headers: {
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': isFile ? body.type : 'application/json' } : {}),
        ...(csrfToken === undefined ? {} : { [CSRF_HEADER]: csrfToken }),
        ...headers,
      },
      ...(signal ? { signal } : {}),
      ...(body !== undefined
        ? { body: isFile ? await body.arrayBuffer() : JSON.stringify(body) }
        : {}),
    };

    let response: Response;
    try {
      response = await fetch(url, init);
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw err;
      }
      throw new ApiError({
        message: err instanceof Error ? err.message : 'Network request failed',
        code: 'INTERNAL',
        status: 0,
      });
    }

    const reissued = response.headers.get(CSRF_HEADER);
    if (reissued) this.csrfToken = reissued;

    const contentType = response.headers.get('content-type') ?? '';
    const isJson = contentType.includes('application/json');

    if (!isJson) {
      if (!response.ok) {
        throw new ApiError({
          message: `Request failed with status ${String(response.status)}`,
          code: 'INTERNAL',
          status: response.status,
          retryAfterSec: retryAfterOf(response),
        });
      }
      return undefined as T;
    }

    let json: unknown;
    try {
      json = await response.json();
    } catch {
      throw new ApiError({
        message: 'Failed to parse JSON response',
        code: 'INTERNAL',
        status: response.status,
      });
    }

    if (!response.ok) {
      const parsed = apiFailureSchema.safeParse(json);
      if (parsed.success) {
        throw new ApiError({
          message: parsed.data.error.message,
          code: parsed.data.error.code,
          status: response.status,
          requestId: parsed.data.error.requestId,
          details: parsed.data.error.details,
          retryAfterSec: retryAfterOf(response),
        });
      }
      throw new ApiError({
        message: `HTTP ${String(response.status)}`,
        code: 'INTERNAL',
        status: response.status,
      });
    }

    if (
      json &&
      typeof json === 'object' &&
      'success' in json &&
      (json as Record<string, unknown>).success === true
    ) {
      const envelope = json as unknown as { data: unknown; meta?: ApiMeta };
      return (
        options.withMeta ? { data: envelope.data, meta: envelope.meta ?? {} } : envelope.data
      ) as T;
    }

    return json as T;
  }

  get<T>(path: string, options?: RequestOptions): Promise<T> {
    return this.request<T>('GET', path, options);
  }

  /**
   * A plain-text GET (e.g. an email's raw headers). Failures still come back as the JSON
   * envelope and become ApiError like everywhere else.
   */
  async getText(path: string, options: RequestOptions = {}): Promise<string> {
    let response: Response;
    try {
      response = await fetch(this.buildUrl(path, options.query), {
        method: 'GET',
        credentials: 'include',
        headers: { Accept: 'text/plain, application/json' },
        ...(options.signal ? { signal: options.signal } : {}),
      });
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') throw err;
      throw new ApiError({ message: 'Network request failed', code: 'INTERNAL', status: 0 });
    }
    if (response.ok) return response.text();
    const parsed = apiFailureSchema.safeParse(await response.json().catch(() => null));
    throw new ApiError({
      message: parsed.success ? parsed.data.error.message : `HTTP ${String(response.status)}`,
      code: parsed.success ? parsed.data.error.code : 'INTERNAL',
      status: response.status,
    });
  }

  /** GET keeping the envelope's `meta` (cursors, counts) next to the data. */
  getWithMeta<T>(path: string, options?: RequestOptions): Promise<WithMeta<T>> {
    return this.request<WithMeta<T>>('GET', path, { ...options, withMeta: true });
  }

  post<T>(path: string, body?: unknown, options?: RequestOptions): Promise<T> {
    return this.request<T>('POST', path, { ...options, body });
  }

  put<T>(path: string, body?: unknown, options?: RequestOptions): Promise<T> {
    return this.request<T>('PUT', path, { ...options, body });
  }

  patch<T>(path: string, body?: unknown, options?: RequestOptions): Promise<T> {
    return this.request<T>('PATCH', path, { ...options, body });
  }

  delete<T>(path: string, options?: RequestOptions): Promise<T> {
    return this.request<T>('DELETE', path, options);
  }
}

export const apiClient = new ApiClient();
