import { HTMLRewriter } from 'html-rewriter-wasm';
import { describe, expect, it } from 'vitest';

import { directivesOf } from '@scheduler/shared/security';

import {
  addNonceHandlers,
  createCspMiddleware,
  generateNonce,
  STATIC_SECURITY_HEADERS,
} from '../csp-middleware';
import type { CspEnv, HtmlRewrite } from '../csp-middleware';

/** lol-html compiled to wasm: the same engine as Workers' HTMLRewriter. */
const wasmRewrite: HtmlRewrite = async (response, nonce) => {
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  // Copied: the wasm side may reuse the chunk's memory.
  const rewriter = new HTMLRewriter((chunk) => {
    chunks.push(new Uint8Array(chunk));
  });
  addNonceHandlers({ on: (selector, handlers) => rewriter.on(selector, handlers) }, nonce);
  try {
    await rewriter.write(new Uint8Array(await response.arrayBuffer()));
    await rewriter.end();
  } finally {
    rewriter.free();
  }
  return new Response(await new Blob(chunks).arrayBuffer(), response);
};

const INDEX_HTML = `<!doctype html>
<html><head>
<script src="/theme-init.js"></script>
<link rel="modulepreload" crossorigin href="/assets/vendor-abc.js">
<link rel="stylesheet" href="/assets/index-abc.css">
<style>.x{}</style>
<script type="module" crossorigin src="/assets/index-abc.js"></script>
</head><body><div id="root"></div></body></html>`;

const html = (body = INDEX_HTML, headers: Record<string, string> = {}) =>
  new Response(body, {
    headers: { 'Content-Type': 'text/html; charset=utf-8', ETag: '"abc"', ...headers },
  });

function run(
  upstream: () => Response,
  env: CspEnv = { API_ORIGIN: 'https://api.example.com' },
  seen: Request[] = [],
) {
  const middleware = createCspMiddleware({ rewrite: wasmRewrite });
  return middleware({
    request: new Request('https://app.example.com/acme/intro', {
      headers: { 'If-None-Match': '"abc"' },
    }),
    env,
    next: (input) => {
      if (input !== undefined) seen.push(input);
      return Promise.resolve(upstream());
    },
  });
}

const nonceOf = (csp: string) =>
  /'nonce-([^']+)'/.exec(directivesOf(csp).get('script-src')?.join(' ') ?? '')?.[1];

describe('CSP edge middleware', () => {
  it('stamps the header nonce on every script, style and modulepreload tag', async () => {
    const res = await run(() => html());
    const body = await res.text();
    const nonce = nonceOf(res.headers.get('Content-Security-Policy') ?? '');

    expect(nonce).toBeDefined();
    const tags = body.match(/<(script|style|link rel="modulepreload")[^>]*>/g) ?? [];
    expect(tags).toHaveLength(4);
    for (const tag of tags) expect(tag).toContain(`nonce="${String(nonce)}"`);
  });

  it('uses a different nonce for every request', async () => {
    const first = await run(() => html());
    const second = await run(() => html());

    expect(nonceOf(first.headers.get('Content-Security-Policy') ?? '')).not.toBe(
      nonceOf(second.headers.get('Content-Security-Policy') ?? ''),
    );
  });

  it('never lets HTML be cached or revalidated', async () => {
    const seen: Request[] = [];
    const res = await run(() => html(), undefined, seen);

    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(res.headers.get('ETag')).toBeNull();
    expect(seen[0]?.headers.get('If-None-Match')).toBeNull();
  });

  it('sends the reporting endpoint and the static security headers', async () => {
    const res = await run(() => html());

    expect(res.headers.get('Reporting-Endpoints')).toBe(
      'csp="https://api.example.com/api/v1/csp-reports"',
    );
    for (const [name, value] of Object.entries(STATIC_SECURITY_HEADERS)) {
      expect(res.headers.get(name)).toBe(value);
    }
  });

  it('switches to Report-Only during the rollout', async () => {
    const res = await run(() => html(), {
      API_ORIGIN: 'https://api.example.com',
      CSP_REPORT_ONLY: 'true',
    });

    expect(res.headers.get('Content-Security-Policy')).toBeNull();
    expect(res.headers.get('Content-Security-Policy-Report-Only')).toContain("'strict-dynamic'");
  });

  it('falls back to the page origin when API_ORIGIN is unset', async () => {
    const res = await run(() => html(), {});

    expect(
      directivesOf(res.headers.get('Content-Security-Policy') ?? '').get('connect-src'),
    ).toContain('https://app.example.com');
  });

  it('leaves non-HTML responses untouched', async () => {
    const asset = new Response('console.log(1)', {
      headers: { 'Content-Type': 'text/javascript', 'Cache-Control': 'public, immutable' },
    });

    const res = await run(() => asset);

    expect(res).toBe(asset);
    expect(res.headers.get('Content-Security-Policy')).toBeNull();
  });

  it('keeps the upstream status (e.g. the SPA 404 page)', async () => {
    const res = await run(
      () => new Response(INDEX_HTML, { status: 404, headers: { 'Content-Type': 'text/html' } }),
    );

    expect(res.status).toBe(404);
  });
});

describe('generateNonce', () => {
  it('is 16 random bytes in base64', () => {
    const nonce = generateNonce();

    expect(atob(nonce)).toHaveLength(16);
    expect(generateNonce()).not.toBe(nonce);
  });
});
