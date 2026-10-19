import { buildWebCsp, isFramablePath, reportingEndpoints } from '@scheduler/shared/security';

import { loadShareMeta, metaTags } from './og-meta';
import type { MetaFetcher } from './og-meta';

/**
 * Edge logic for the Cloudflare Pages Function in `functions/_middleware.ts` (Phase 8 M0,
 * decision D1). Lives outside `functions/` because every module there becomes a route. Written
 * against the plain Fetch API so it runs in Workers and in Vitest alike.
 */

/** Every tag a strict nonce policy needs to see the nonce on. */
export const NONCE_SELECTOR = 'script, style, link[rel="modulepreload"]';
const NONCE_BYTES = 16;

/** Mirrors `public/_headers`: Pages does not apply that file to responses a Function returns. */
export const STATIC_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'X-Frame-Options': 'DENY',
};

const CONDITIONAL_REQUEST_HEADERS = ['If-None-Match', 'If-Modified-Since'];
const VALIDATOR_RESPONSE_HEADERS = ['ETag', 'Last-Modified'];

export interface RewrittenElement {
  setAttribute(name: string, value: string): unknown;
  append(content: string, options: { html: boolean }): unknown;
}

/** The slice of `HTMLRewriter` used here (Workers' and html-rewriter-wasm's share it). */
export interface ElementRewriter<Result> {
  on(selector: string, handlers: { element(element: RewrittenElement): void }): Result;
}

export function addNonceHandlers<Result>(rewriter: ElementRewriter<Result>, nonce: string): Result {
  return rewriter.on(NONCE_SELECTOR, {
    element(element) {
      element.setAttribute('nonce', nonce);
    },
  });
}

/** Phase 12 M5: link-preview tags at the end of `<head>` (already escaped by `metaTags`). */
export function addHeadHandlers<Result>(rewriter: ElementRewriter<Result>, html: string): Result {
  return rewriter.on('head', {
    element(element) {
      element.append(html, { html: true });
    },
  });
}

/** 16 random bytes, base64: fresh for every HTML response, never cached or reused. */
export function generateNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(NONCE_BYTES));
  return btoa(String.fromCharCode(...bytes));
}

export interface CspEnv {
  /** e.g. `https://api.example.com`. Falls back to the page's own origin (connect-src 'self'). */
  API_ORIGIN?: string;
  /** `true` during the staging rollout: report violations without blocking them. */
  CSP_REPORT_ONLY?: string;
  /** Phase 12 M5: the embed site, which the owner app frames for the share preview. */
  EMBED_ORIGIN?: string;
}

export interface MiddlewareContext {
  request: Request;
  env: CspEnv;
  next: (input?: Request) => Promise<Response>;
}

/** `head`: extra tags for `<head>`, or null for none. */
export type HtmlRewrite = (
  response: Response,
  nonce: string,
  head: string | null,
) => Response | Promise<Response>;

const plainFetch: MetaFetcher = (url, signal) => fetch(url, { signal });

const isHtml = (response: Response) =>
  (response.headers.get('content-type') ?? '').toLowerCase().includes('text/html');

/** Asks for a full response: a 304 would make the browser reuse HTML carrying an old nonce. */
function unconditional(request: Request): Request {
  const headers = new Headers(request.headers);
  for (const name of CONDITIONAL_REQUEST_HEADERS) headers.delete(name);
  return new Request(request, { headers });
}

/**
 * HTML responses get a per-request nonce on every script/style tag and the matching CSP
 * (enforced, or Report-Only while rolling out), `Reporting-Endpoints`, `Cache-Control: no-store`
 * and the static security headers. Everything else (hashed assets) passes through untouched.
 * Public profile and event pages also get link-preview tags (Phase 12 M5), fetched alongside.
 */
export function createCspMiddleware({
  rewrite,
  nonce = generateNonce,
  fetchMeta = plainFetch,
}: {
  rewrite: HtmlRewrite;
  nonce?: () => string;
  fetchMeta?: MetaFetcher;
}) {
  return async ({ request, env, next }: MiddlewareContext): Promise<Response> => {
    const url = new URL(request.url);
    const apiOrigin = env.API_ORIGIN ?? url.origin;
    const meta =
      request.method === 'GET'
        ? loadShareMeta({ apiOrigin, pathname: url.pathname, fetcher: fetchMeta })
        : Promise.resolve(null);
    const response = await next(unconditional(request));
    if (!isHtml(response)) return response;

    const value = nonce();
    const shareMeta = await meta;
    // Phase 12 M4: booking pages under /embed/ may be framed by https pages; nothing else may.
    const allowFraming = isFramablePath(url.pathname);
    const rewritten = await rewrite(
      response,
      value,
      shareMeta === null ? null : metaTags(shareMeta),
    );
    const headers = new Headers(rewritten.headers);
    const cspHeader =
      env.CSP_REPORT_ONLY === 'true'
        ? 'Content-Security-Policy-Report-Only'
        : 'Content-Security-Policy';
    const frameOrigins = env.EMBED_ORIGIN === undefined ? [] : [env.EMBED_ORIGIN];
    headers.set(cspHeader, buildWebCsp({ nonce: value, apiOrigin, allowFraming, frameOrigins }));
    headers.set('Reporting-Endpoints', reportingEndpoints(apiOrigin));
    headers.set('Cache-Control', 'no-store');
    for (const name of VALIDATOR_RESPONSE_HEADERS) headers.delete(name);
    for (const [name, headerValue] of Object.entries(STATIC_SECURITY_HEADERS)) {
      headers.set(name, headerValue);
    }
    if (allowFraming) {
      // X-Frame-Options cannot allow other sites, and COOP would cut the embed off from its host.
      headers.delete('X-Frame-Options');
      headers.delete('Cross-Origin-Opener-Policy');
    }
    return new Response(rewritten.body, {
      status: rewritten.status,
      statusText: rewritten.statusText,
      headers,
    });
  };
}
