import { HTMLRewriter } from 'html-rewriter-wasm';
import { describe, expect, it, vi } from 'vitest';

import { directivesOf } from '@scheduler/shared/security';

import {
  addHeadHandlers,
  addNonceHandlers,
  createCspMiddleware,
  generateNonce,
  STATIC_SECURITY_HEADERS,
} from '../csp-middleware';
import type { CspEnv, HtmlRewrite } from '../csp-middleware';
import type { MetaFetcher } from '../og-meta';

/** lol-html compiled to wasm: the same engine as Workers' HTMLRewriter. */
const wasmRewrite: HtmlRewrite = async (response, nonce, head) => {
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  // Copied: the wasm side may reuse the chunk's memory.
  const rewriter = new HTMLRewriter((chunk) => {
    chunks.push(new Uint8Array(chunk));
  });
  const on = {
    on: (selector: string, handlers: Parameters<HTMLRewriter['on']>[1]) =>
      rewriter.on(selector, handlers),
  };
  addNonceHandlers(on, nonce);
  if (head !== null) addHeadHandlers(on, head);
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
  path = '/acme/intro',
  fetchMeta: MetaFetcher = () => Promise.reject(new Error('no API in this test')),
) {
  const middleware = createCspMiddleware({ rewrite: wasmRewrite, fetchMeta });
  return middleware({
    request: new Request(`https://app.example.com${path}`, {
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

describe('framing (Phase 12 M4)', () => {
  it('lets https pages frame /embed/... booking pages, without X-Frame-Options', async () => {
    const res = await run(() => html(), undefined, [], '/embed/acme/intro');

    expect(
      directivesOf(res.headers.get('Content-Security-Policy') ?? '').get('frame-ancestors'),
    ).toEqual(['https:']);
    expect(res.headers.get('X-Frame-Options')).toBeNull();
  });

  it.each(['/acme/intro', '/app/bookings', '/auth/login', '/acme'])(
    'keeps %s unframeable',
    async (path) => {
      const res = await run(() => html(), undefined, [], path);

      expect(
        directivesOf(res.headers.get('Content-Security-Policy') ?? '').get('frame-ancestors'),
      ).toEqual(["'none'"]);
      expect(res.headers.get('X-Frame-Options')).toBe('DENY');
    },
  );
});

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

describe('share preview (Phase 12 M5)', () => {
  it('lets the app frame the embed site when one is configured', async () => {
    const res = await run(() => html(), {
      API_ORIGIN: 'https://api.example.com',
      EMBED_ORIGIN: 'https://embed.example.com',
    });

    expect(directivesOf(res.headers.get('Content-Security-Policy') ?? '').get('frame-src')).toEqual(
      ['https://challenges.cloudflare.com', 'https://embed.example.com'],
    );
  });
});

describe('link previews (Phase 12 M5)', () => {
  const META = {
    title: 'Intro · Acme',
    description: 'Pick a time',
    image: 'https://api.example.com/api/v1/public/acme/intro/og.png?v=1',
    url: 'https://app.example.com/acme/intro',
    noindex: false,
  };
  const api: MetaFetcher = () =>
    Promise.resolve(new Response(JSON.stringify({ success: true, data: META })));

  it('adds Open Graph tags to public event pages, still nonced', async () => {
    const res = await run(() => html(), undefined, [], '/acme/intro', api);
    const body = await res.text();

    expect(body).toContain('<meta property="og:title" content="Intro · Acme">');
    expect(body.indexOf('og:title')).toBeLessThan(body.indexOf('</head>'));
    expect(body).toContain(
      `<script src="/theme-init.js" nonce="${nonceOf(res.headers.get('Content-Security-Policy') ?? '') ?? ''}">`,
    );
  });

  it('asks the API origin for the meta', async () => {
    const urls: string[] = [];
    await run(
      () => html(),
      undefined,
      [],
      '/acme',
      (url, signal) => {
        urls.push(url);
        return api(url, signal);
      },
    );

    expect(urls).toEqual(['https://api.example.com/api/v1/public/acme/meta.json']);
  });

  it('serves the page untouched when the API fails', async () => {
    const res = await run(() => html(), undefined, [], '/acme/intro');

    expect(res.status).toBe(200);
    expect(await res.text()).not.toContain('og:');
  });

  it('leaves app pages alone', async () => {
    const fetchMeta = vi.fn(api);
    const res = await run(() => html(), undefined, [], '/app/bookings', fetchMeta);

    expect(await res.text()).not.toContain('og:');
    expect(fetchMeta).not.toHaveBeenCalled();
  });
});

describe('generateNonce', () => {
  it('is 16 random bytes in base64', () => {
    const nonce = generateNonce();

    expect(atob(nonce)).toHaveLength(16);
    expect(generateNonce()).not.toBe(nonce);
  });
});
