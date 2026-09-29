import { apiFailureSchema } from '@scheduler/shared';

import { env } from './env.ts';

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly requestId?: string | undefined;
  readonly details?: unknown;

  constructor(opts: {
    message: string;
    code: string;
    status: number;
    requestId?: string | undefined;
    details?: unknown;
  }) {
    super(opts.message);
    this.name = 'ApiError';
    this.code = opts.code;
    this.status = opts.status;
    this.requestId = opts.requestId;
    this.details = opts.details;
  }
}

export interface RequestOptions {
  signal?: AbortSignal | undefined;
  headers?: Record<string, string> | undefined;
  query?: Record<string, string | number | boolean | undefined | null> | undefined;
}

export class ApiClient {
  private readonly baseUrl: string;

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

  private async request<T>(
    method: string,
    path: string,
    options: RequestOptions & { body?: unknown } = {},
  ): Promise<T> {
    const { signal, headers = {}, query, body } = options;
    const url = this.buildUrl(path, query);

    const init: RequestInit = {
      method,
      credentials: 'include',
      headers: {
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      ...(signal ? { signal } : {}),
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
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

    const contentType = response.headers.get('content-type') ?? '';
    const isJson = contentType.includes('application/json');

    if (!isJson) {
      if (!response.ok) {
        throw new ApiError({
          message: `Request failed with status ${String(response.status)}`,
          code: 'INTERNAL',
          status: response.status,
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
      return (json as Record<string, unknown>).data as T;
    }

    return json as T;
  }

  get<T>(path: string, options?: RequestOptions): Promise<T> {
    return this.request<T>('GET', path, options);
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
