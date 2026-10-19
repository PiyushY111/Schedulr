import { addHeadHandlers, addNonceHandlers, createCspMiddleware } from '../edge/csp-middleware';
import type { CspEnv } from '../edge/csp-middleware';
import { META_CACHE_SECONDS } from '../edge/og-meta';

/**
 * Cloudflare Pages Function (Phase 8 M0, decision D1): a per-request CSP nonce for the SPA's
 * HTML, plus link-preview tags on public pages (Phase 12 M5). Logic and tests live in `edge/`;
 * this file only binds Workers' HTMLRewriter and edge cache.
 */
const middleware = createCspMiddleware({
  rewrite: (response, nonce, head) => {
    const rewriter = addNonceHandlers(new HTMLRewriter(), nonce);
    return (head === null ? rewriter : addHeadHandlers(rewriter, head)).transform(response);
  },
  fetchMeta: (url, signal) =>
    fetch(url, { signal, cf: { cacheEverything: true, cacheTtl: META_CACHE_SECONDS } }),
});

export const onRequest: PagesFunction<CspEnv> = (context) =>
  middleware({
    request: context.request,
    env: context.env,
    next: (input) => context.next(input),
  });
