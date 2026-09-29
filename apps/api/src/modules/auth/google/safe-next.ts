const DEFAULT_NEXT = '/app';
const MAX_NEXT_LENGTH = 512;
/** `/app` itself, or a path, query or fragment under it. */
const APP_PATH = /^\/app(?:[/?#]|$)/;

/**
 * Where to send the browser after Google sign-in: only same-origin paths inside the app, so
 * `next` can never become an open redirect (`//evil.com`, `/\evil.com`, absolute URLs…).
 */
export function safeNext(next: string | undefined): string {
  if (next === undefined || next.length > MAX_NEXT_LENGTH) return DEFAULT_NEXT;
  if (!APP_PATH.test(next) || next.includes('//') || next.includes('\\')) return DEFAULT_NEXT;
  return next;
}
