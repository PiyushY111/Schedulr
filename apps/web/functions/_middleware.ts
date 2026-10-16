import { addNonceHandlers, createCspMiddleware } from '../edge/csp-middleware';
import type { CspEnv } from '../edge/csp-middleware';

/**
 * Cloudflare Pages Function (Phase 8 M0, decision D1): a per-request CSP nonce for the SPA's
 * HTML. Logic and tests live in `edge/`; this file only binds Workers' HTMLRewriter.
 */
const middleware = createCspMiddleware({
  rewrite: (response, nonce) => addNonceHandlers(new HTMLRewriter(), nonce).transform(response),
});

export const onRequest: PagesFunction<CspEnv> = (context) =>
  middleware({
    request: context.request,
    env: context.env,
    next: (input) => context.next(input),
  });
