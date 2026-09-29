import { ApiError } from './api-client.ts';

/** Server reason codes (password policy) → words for people. */
const REASONS: Readonly<Record<string, string>> = {
  too_short: 'Use at least 12 characters',
  too_long: 'Use at most 128 characters',
  common: 'This password is too common. Choose something less guessable.',
};

interface FieldErrorDetails {
  body?: { fieldErrors?: Record<string, string[] | undefined> };
}

/** First message per field from a 400 VALIDATION_FAILED `details.body.fieldErrors`. */
export function serverFieldErrors(error: unknown): Record<string, string> {
  if (!(error instanceof ApiError)) return {};
  const fields = (error.details as FieldErrorDetails | undefined)?.body?.fieldErrors ?? {};
  const entries = Object.entries(fields).flatMap(([field, messages]) => {
    const first = messages?.[0];
    return first === undefined ? [] : [[field, REASONS[first] ?? first] as const];
  });
  return Object.fromEntries(entries);
}

/**
 * True when the error will be shown on a rendered field (so the form alert can stay quiet).
 * Otherwise the form must show an alert: an error on a field the form lacks would vanish.
 */
export function shownOnFields(error: unknown, fields: readonly string[]): boolean {
  return Object.keys(serverFieldErrors(error)).some((field) => fields.includes(field));
}

const minutes = (seconds: number | undefined) => Math.max(1, Math.ceil((seconds ?? 60) / 60));
const plural = (count: number) => `${String(count)} minute${count === 1 ? '' : 's'}`;

/** A sentence for the form's alert region; field-level problems are handled separately. */
export function formErrorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return 'Something went wrong. Please try again.';
  switch (error.code) {
    case 'ACCOUNT_LOCKED':
      return `Too many failed attempts. Try again in ${plural(minutes(error.retryAfterSec))}.`;
    case 'RATE_LIMITED':
      return `Too many requests. Try again in ${plural(minutes(error.retryAfterSec))}.`;
    case 'INVALID_CREDENTIALS':
      return 'Email or password is incorrect.';
    case 'TOKEN_INVALID':
      return 'This link is invalid or has expired.';
    case 'VALIDATION_FAILED':
      return 'Please check the highlighted fields.';
    default:
      return error.status === 0 ? 'Cannot reach the server. Check your connection.' : error.message;
  }
}
