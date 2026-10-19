import type { ShareMeta } from '@scheduler/shared';
import { isReservedUsername } from '@scheduler/shared/reserved-usernames';

/**
 * Phase 12 M5 (decision D5): link previews. Crawlers do not run the SPA, so the edge adds Open
 * Graph tags for public profile and event pages to the HTML itself, from the API's `meta.json`.
 * Anything going wrong leaves the page as it was: a preview is never worth a broken page.
 */

export const META_TIMEOUT_MS = 5000;
/** Edge cache for `meta.json` (seconds); the API sends the same `max-age`. */
export const META_CACHE_SECONDS = 600;

const SEGMENT = /^[a-z0-9-]{1,64}$/;

/** `/:username` or `/:username/:eventSlug` → its meta endpoint path; null for any other page. */
export function shareMetaPath(pathname: string): string | null {
  const segments = pathname.toLowerCase().split('/').filter(Boolean);
  if (segments.length < 1 || segments.length > 2) return null;
  if (!segments.every((segment) => SEGMENT.test(segment))) return null;
  const [username] = segments;
  if (username === undefined || isReservedUsername(username)) return null;
  return `/api/v1/public/${segments.join('/')}/meta.json`;
}

export type MetaFetcher = (url: string, signal: AbortSignal) => Promise<Response>;

const isHttpUrl = (value: unknown): value is string => {
  if (typeof value !== 'string') return false;
  try {
    const { protocol } = new URL(value);
    return protocol === 'https:' || protocol === 'http:';
  } catch {
    return false;
  }
};

/** The API's envelope, checked by hand: Zod would weigh down every page request at the edge. */
function shareMetaOf(body: unknown): ShareMeta | null {
  if (typeof body !== 'object' || body === null) return null;
  const { success, data } = body as { success?: unknown; data?: unknown };
  if (success !== true || typeof data !== 'object' || data === null) return null;
  const meta = data as Record<string, unknown>;
  const { title, description, image, url, noindex } = meta;
  if (typeof title !== 'string' || typeof description !== 'string') return null;
  if (!isHttpUrl(url) || typeof noindex !== 'boolean') return null;
  if (image !== null && !isHttpUrl(image)) return null;
  return { title, description, image, url, noindex };
}

export async function loadShareMeta({
  apiOrigin,
  pathname,
  fetcher,
  timeoutMs = META_TIMEOUT_MS,
}: {
  apiOrigin: string;
  pathname: string;
  fetcher: MetaFetcher;
  timeoutMs?: number;
}): Promise<ShareMeta | null> {
  const path = shareMetaPath(pathname);
  if (path === null) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);
  try {
    const response = await fetcher(`${apiOrigin.replace(/\/$/, '')}${path}`, controller.signal);
    if (!response.ok) return null;
    return shareMetaOf(await response.json());
  } catch {
    // Timeout, network or bad JSON: serve the page without previews.
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '"': '&quot;',
  '<': '&lt;',
  '>': '&gt;',
  "'": '&#39;',
};
const escapeAttribute = (value: string) =>
  value.replace(/[&"<>']/g, (char) => ESCAPES[char] ?? char);

/** The `<head>` additions, every value escaped. */
export function metaTags(meta: ShareMeta): string {
  const property = (name: string, value: string) =>
    `<meta property="${name}" content="${escapeAttribute(value)}">`;
  const named = (name: string, value: string) =>
    `<meta name="${name}" content="${escapeAttribute(value)}">`;
  return [
    property('og:type', 'website'),
    property('og:site_name', 'Schedulr'),
    property('og:title', meta.title),
    property('og:description', meta.description),
    property('og:url', meta.url),
    ...(meta.image === null
      ? []
      : [
          property('og:image', meta.image),
          property('og:image:width', '1200'),
          property('og:image:height', '630'),
        ]),
    named('twitter:card', meta.image === null ? 'summary' : 'summary_large_image'),
    `<link rel="canonical" href="${escapeAttribute(meta.url)}">`,
    ...(meta.noindex ? [named('robots', 'noindex')] : []),
  ].join('');
}
