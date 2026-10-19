/**
 * Content-Security-Policy builders (Phase 8 M0). Pure: shared by the web edge function that
 * injects a per-request nonce and by the API's header middleware.
 */

const TURNSTILE_ORIGIN = 'https://challenges.cloudflare.com';
export const CSP_REPORT_PATH = '/api/v1/csp-reports';
/** Reporting API group name: `report-to csp` + `Reporting-Endpoints: csp="…"`. */
export const CSP_REPORT_GROUP = 'csp';

/** base64 / base64url only: a nonce ends up inside a quoted source expression. */
const NONCE_PATTERN = /^[A-Za-z0-9+/_-]+={0,2}$/;

export interface WebCspOptions {
  /** Fresh per response (16 random bytes, base64). Never reuse one across responses. */
  nonce: string;
  /** e.g. `https://api.example.com`: fetch target and report receiver. */
  apiOrigin: string;
  /** Phase 12 embeds open this for booking pages only; everything else stays unframeable. */
  allowFraming?: boolean;
  /** Phase 12 M5: origins the app itself may frame (the embed site, for the share preview). */
  frameOrigins?: readonly string[];
}

const withoutTrailingSlash = (origin: string) => origin.replace(/\/+$/, '');

/** Phase 12 M4: booking pages for embeds live here; nothing else of the web app may be framed. */
export const EMBED_PATH_PREFIX = '/embed/';

/** True only for `/embed/...` (case-sensitive, like the router). */
export const isFramablePath = (pathname: string): boolean => pathname.startsWith(EMBED_PATH_PREFIX);

/** `https://host[:port]` only: an origin is pasted into the policy, so nothing else may get in. */
const ORIGIN_PATTERN = /^https?:\/\/[a-z0-9.-]+(?::\d+)?$/i;

function frameSources(frameOrigins: readonly string[]): string[] {
  return frameOrigins.map((raw) => {
    const origin = withoutTrailingSlash(raw);
    if (!ORIGIN_PATTERN.test(origin)) throw new Error(`Not a plain origin for frame-src: ${raw}`);
    return origin;
  });
}

export const cspReportUri = (apiOrigin: string): string =>
  `${withoutTrailingSlash(apiOrigin)}${CSP_REPORT_PATH}`;

/** `Reporting-Endpoints` header value pointing the `csp` group at the API. */
export const reportingEndpoints = (apiOrigin: string): string =>
  `${CSP_REPORT_GROUP}="${cspReportUri(apiOrigin)}"`;

const serialize = (directives: readonly (readonly string[])[]) =>
  directives.map((parts) => parts.join(' ')).join('; ');

/**
 * The web app's policy. `'strict-dynamic'` lets the nonced entry module load its chunks (and
 * the Turnstile loader inject its script); browsers that support it ignore host sources there,
 * which is intended. Inline and eval script execution is never allowed.
 */
export function buildWebCsp({
  nonce,
  apiOrigin,
  allowFraming = false,
  frameOrigins = [],
}: WebCspOptions): string {
  if (!NONCE_PATTERN.test(nonce)) throw new Error('CSP nonce must be base64');
  const api = withoutTrailingSlash(apiOrigin);
  const nonceSource = `'nonce-${nonce}'`;
  return serialize([
    ['default-src', "'self'"],
    ['script-src', nonceSource, "'strict-dynamic'", TURNSTILE_ORIGIN],
    ['style-src', "'self'", nonceSource],
    // Avatars are served by the API.
    ['img-src', "'self'", 'data:', 'blob:', api],
    ['font-src', "'self'"],
    ['connect-src', "'self'", api],
    ['frame-src', TURNSTILE_ORIGIN, ...frameSources(frameOrigins)],
    // Phase 10 M4: the push service worker; `'strict-dynamic'` would otherwise block it.
    ['worker-src', "'self'"],
    ['frame-ancestors', allowFraming ? 'https:' : "'none'"],
    ['form-action', "'self'"],
    ['base-uri', "'none'"],
    ['object-src', "'none'"],
    ['upgrade-insecure-requests'],
    ['report-uri', cspReportUri(api)],
    ['report-to', CSP_REPORT_GROUP],
  ]);
}

/**
 * The web app's policy where the host serves fixed headers (Render static site), so no per-request
 * nonce: scripts from this origin only (the build has no inline script; `theme-init.js` is a file)
 * and Turnstile. `/api` is proxied on the same origin, so `'self'` covers fetches and reports.
 * Inline styles are allowed (never inline scripts): toasts (sonner) and the dialog scroll lock
 * (react-remove-scroll) insert `<style>` tags at runtime, and without a nonce nothing else lets them.
 */
export function buildStaticWebCsp({
  allowFraming = false,
  frameOrigins = [],
}: Pick<WebCspOptions, 'allowFraming' | 'frameOrigins'> = {}): string {
  return serialize([
    ['default-src', "'self'"],
    ['script-src', "'self'", TURNSTILE_ORIGIN],
    ['style-src', "'self'", "'unsafe-inline'"],
    ['img-src', "'self'", 'data:', 'blob:'],
    ['font-src', "'self'"],
    ['connect-src', "'self'"],
    ['frame-src', TURNSTILE_ORIGIN, ...frameSources(frameOrigins)],
    ['worker-src', "'self'"],
    // Phase 12 M4: the embed site (booking pages only) may be framed by any https page.
    ['frame-ancestors', allowFraming ? 'https:' : "'none'"],
    ['form-action', "'self'"],
    ['base-uri', "'none'"],
    ['object-src', "'none'"],
    ['upgrade-insecure-requests'],
    ['report-uri', CSP_REPORT_PATH],
  ]);
}

/** JSON API: nothing may load, nothing may frame it. */
export const API_CSP = serialize([
  ['default-src', "'none'"],
  ['frame-ancestors', "'none'"],
]);

/** Parses a policy into `directive → sources` (tests and the report endpoint use it). */
export function directivesOf(policy: string): Map<string, string[]> {
  return new Map(
    policy
      .split(';')
      .map((part) => part.trim().split(/\s+/))
      .filter(([name]) => name !== undefined && name !== '')
      .map(([name = '', ...sources]) => [name.toLowerCase(), sources]),
  );
}
