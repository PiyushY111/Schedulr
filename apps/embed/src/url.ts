/** The web app every embed loads; checked against each `url` so an embed never frames elsewhere. */
export const APP_ORIGIN = __APP_ORIGIN__;
/** M4: the framed pages (and so every message) come from here. */
export const FRAME_ORIGIN = __FRAME_ORIGIN__;

const LOCAL_HOSTS = ['localhost', '127.0.0.1'];

export interface FrameOptions {
  /** The event's booking page, e.g. `https://app.example.com/priya/intro`. */
  url: string;
  theme?: 'light' | 'dark' | 'auto';
  hideDetails?: boolean;
  /** `name`, `email`, or `a1`, `a2`… (the N-th question) → its value (prefill_<key>). */
  prefill?: Record<string, string>;
  /** M4: after booking, follow the event's redirect in the host page's window. */
  redirect?: 'top';
}

/**
 * The booking page URL, or null when it is not https on the app's origin (plain http only for a
 * local app). Path must be `/<username>/<event>`.
 */
export function bookingUrl(raw: unknown): URL | null {
  if (typeof raw !== 'string') return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const secure = url.protocol === 'https:' || LOCAL_HOSTS.includes(url.hostname);
  const parts = url.pathname.split('/').filter(Boolean);
  return secure && url.origin === APP_ORIGIN && parts.length === 2 ? url : null;
}

/** The framed page: `/embed/<username>/<event>` with the host, theme, prefill and UTM params. */
export function frameUrl(page: URL, options: FrameOptions, host: string): string {
  const out = new URL(`/embed${page.pathname}`, FRAME_ORIGIN);
  page.searchParams.forEach((value, key) => {
    if (key.startsWith('utm_')) out.searchParams.set(key, value);
  });
  out.searchParams.set('embed_host', host);
  if (options.theme) out.searchParams.set('theme', options.theme);
  if (options.hideDetails) out.searchParams.set('hide_details', '1');
  if (options.redirect === 'top') out.searchParams.set('redirect', 'top');
  Object.keys(options.prefill ?? {}).forEach((key) => {
    out.searchParams.set(`prefill_${key}`, String(options.prefill?.[key]));
  });
  return out.toString();
}
