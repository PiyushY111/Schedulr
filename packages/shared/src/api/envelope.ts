import { z } from 'zod';

import type { ErrorCode } from '../errors/error-codes';

export interface ApiMeta {
  cursor?: string | null;
  total?: number;
  /** Keyset pagination: pass back as `cursor` for the next page; null on the last page. */
  nextCursor?: string | null;
  /** Per-tab totals for badges (e.g. owner bookings). */
  counts?: Record<string, number>;
}

export interface ApiSuccess<T> {
  success: true;
  data: T;
  meta?: ApiMeta;
}

export interface ApiErrorBody {
  code: ErrorCode;
  message: string;
  details?: unknown;
  requestId: string;
}

export interface ApiFailure {
  success: false;
  error: ApiErrorBody;
}

export type ApiResponse<T> = ApiSuccess<T> | ApiFailure;

export function apiSuccess<T>(data: T, meta?: ApiMeta): ApiSuccess<T> {
  return meta === undefined ? { success: true, data } : { success: true, data, meta };
}

export function apiFailure({ details, ...rest }: ApiErrorBody): ApiFailure {
  return { success: false, error: details === undefined ? rest : { ...rest, details } };
}

/**
 * Validates error bodies on the client. `code` is any non-empty string so an older web bundle
 * still parses codes added by a newer API; narrow with `isErrorCode()` when branching.
 */
export const apiFailureSchema = z.object({
  success: z.literal(false),
  error: z.object({
    code: z.string().min(1),
    message: z.string(),
    details: z.unknown().optional(),
    requestId: z.string(),
  }),
});
