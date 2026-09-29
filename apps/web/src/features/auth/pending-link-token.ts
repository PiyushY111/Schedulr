/**
 * An emailed link opened while signed out (e.g. /app/settings/confirm-email?token=…) must not
 * carry its token through the login URL. The /app loader parks it here, for the path it belongs
 * to, and the page picks it up after sign-in.
 */
const KEY = 'scheduler:pending-link-token';

interface Pending {
  path: string;
  token: string;
}

export function parkLinkToken(path: string, token: string): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ path, token } satisfies Pending));
  } catch {
    // Storage unavailable (private mode): the user can simply open the link again.
  }
}

/**
 * The parked token for `path`, without removing it: safe to call during render, which React may
 * repeat or discard. Call `clearLinkToken` once the token has been used.
 */
export function peekLinkToken(path: string): string | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (raw === null) return null;
    const pending = JSON.parse(raw) as Pending;
    return pending.path === path ? pending.token : null;
  } catch {
    return null;
  }
}

export function clearLinkToken(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Nothing to clear.
  }
}
