import { describe, expect, it } from 'vitest';

import {
  API_CSP,
  buildStaticWebCsp,
  buildWebCsp,
  CSP_REPORT_GROUP,
  CSP_REPORT_PATH,
  cspReportUri,
  directivesOf,
  isFramablePath,
} from '../csp';

const NONCE = 'bm9uY2Utbm9uY2Utbm9uY2U=';
const OPTIONS = { nonce: NONCE, apiOrigin: 'https://api.example.com' };

describe('buildWebCsp', () => {
  it('puts the nonce in script-src and style-src', () => {
    const csp = buildWebCsp(OPTIONS);

    expect(csp.split(`'nonce-${NONCE}'`)).toHaveLength(3);
    expect(directivesOf(csp).get('script-src')).toContain(`'nonce-${NONCE}'`);
    expect(directivesOf(csp).get('style-src')).toContain(`'nonce-${NONCE}'`);
  });

  it("uses 'strict-dynamic' and never allows inline or eval scripts", () => {
    const scriptSrc = directivesOf(buildWebCsp(OPTIONS)).get('script-src') ?? [];

    expect(scriptSrc).toContain("'strict-dynamic'");
    expect(scriptSrc).not.toContain("'unsafe-inline'");
    expect(scriptSrc).not.toContain("'unsafe-eval'");
  });

  it('allows the Turnstile script and iframe', () => {
    const directives = directivesOf(buildWebCsp(OPTIONS));

    expect(directives.get('script-src')).toContain('https://challenges.cloudflare.com');
    expect(directives.get('frame-src')).toEqual(['https://challenges.cloudflare.com']);
    // Phase 10 M4: the push service worker (/push-sw.js) cannot carry a nonce.
    expect(directives.get('worker-src')).toEqual(["'self'"]);
  });

  it('lets the app call its API and show the avatars it serves', () => {
    const connect = directivesOf(buildWebCsp(OPTIONS)).get('connect-src');

    expect(connect).toEqual(["'self'", 'https://api.example.com']);
    expect(directivesOf(buildWebCsp(OPTIONS)).get('img-src')).toContain('https://api.example.com');
  });

  it('forbids framing, plugins and <base> by default', () => {
    const directives = directivesOf(buildWebCsp(OPTIONS));

    expect(directives.get('frame-ancestors')).toEqual(["'none'"]);
    expect(directives.get('object-src')).toEqual(["'none'"]);
    expect(directives.get('base-uri')).toEqual(["'none'"]);
    expect(directives.get('form-action')).toEqual(["'self'"]);
    expect(directives.has('upgrade-insecure-requests')).toBe(true);
  });

  it("allowFraming opens frame-ancestors to https pages (Phase 12's embeds)", () => {
    const directives = directivesOf(buildWebCsp({ ...OPTIONS, allowFraming: true }));

    expect(directives.get('frame-ancestors')).toEqual(['https:']);
  });

  it('frameOrigins lets the app frame the embed site (Phase 12 M5 preview)', () => {
    const embed = 'https://embed.example.com';

    expect(
      directivesOf(buildWebCsp({ ...OPTIONS, frameOrigins: [embed] })).get('frame-src'),
    ).toEqual(['https://challenges.cloudflare.com', embed]);
    expect(
      directivesOf(buildStaticWebCsp({ frameOrigins: [`${embed}/`] })).get('frame-src'),
    ).toEqual(['https://challenges.cloudflare.com', embed]);
  });

  it.each(['', 'https://a.com; script-src *', "'self'", 'https://a.com b'])(
    'refuses a frame origin that is not a plain origin: %j',
    (origin) => {
      expect(() => buildStaticWebCsp({ frameOrigins: [origin] })).toThrow(/origin/i);
    },
  );

  it('the static policy opens framing only when asked (the embed site)', () => {
    expect(directivesOf(buildStaticWebCsp()).get('frame-ancestors')).toEqual(["'none'"]);
    expect(directivesOf(buildStaticWebCsp({ allowFraming: true })).get('frame-ancestors')).toEqual([
      'https:',
    ]);
  });

  it('only /embed/... paths are framable', () => {
    expect(isFramablePath('/embed/priya/intro')).toBe(true);
    for (const path of [
      '/',
      '/app',
      '/auth/login',
      '/priya',
      '/priya/intro',
      '/embedx/a',
      '/Embed/a',
    ])
      expect(isFramablePath(path)).toBe(false);
  });

  it('reports to the API through report-uri and the Reporting API group', () => {
    const directives = directivesOf(buildWebCsp(OPTIONS));

    expect(directives.get('report-uri')).toEqual(['https://api.example.com/api/v1/csp-reports']);
    expect(directives.get('report-to')).toEqual([CSP_REPORT_GROUP]);
  });

  it('drops a trailing slash from the API origin', () => {
    expect(cspReportUri('https://api.example.com/')).toBe(
      'https://api.example.com/api/v1/csp-reports',
    );
  });

  it.each(['', 'has space', "quote'", 'semi;colon'])('refuses an unsafe nonce %j', (nonce) => {
    expect(() => buildWebCsp({ ...OPTIONS, nonce })).toThrow(/nonce/i);
  });
});

describe('API_CSP', () => {
  it('allows nothing and forbids framing', () => {
    expect(directivesOf(API_CSP).get('default-src')).toEqual(["'none'"]);
    expect(directivesOf(API_CSP).get('frame-ancestors')).toEqual(["'none'"]);
  });
});

describe('buildStaticWebCsp (static hosting, API proxied on the same origin)', () => {
  const csp = buildStaticWebCsp();
  const directives = directivesOf(csp);

  it('runs only same-origin scripts and Turnstile: no inline, no eval, no nonce', () => {
    const scriptSrc = directives.get('script-src') ?? [];

    expect(scriptSrc).toEqual(["'self'", 'https://challenges.cloudflare.com']);
    expect(csp).not.toMatch(/unsafe-eval|nonce-|strict-dynamic/);
  });

  it('allows inline styles only, for libraries that insert <style> tags; fonts stay same-origin', () => {
    expect(directives.get('style-src')).toEqual(["'self'", "'unsafe-inline'"]);
    expect(directives.get('font-src')).toEqual(["'self'"]);
  });

  it('talks to the API on its own origin and reports there', () => {
    expect(directives.get('connect-src')).toEqual(["'self'"]);
    expect(directives.get('report-uri')).toEqual([CSP_REPORT_PATH]);
  });

  it('keeps the other protections of the nonce policy', () => {
    const nonced = directivesOf(buildWebCsp(OPTIONS));
    for (const name of ['frame-src', 'worker-src', 'frame-ancestors', 'object-src'])
      expect(directives.get(name), name).toEqual(nonced.get(name));
    // Same origin here: avatars come through the /api proxy.
    expect(directives.get('img-src')).toEqual(["'self'", 'data:', 'blob:']);
    expect(directives.get('base-uri')).toEqual(["'none'"]);
  });
});
