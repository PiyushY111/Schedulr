import { describe, expect, it, vi } from 'vitest';

import { loadShareMeta, metaTags, shareMetaPath } from '../og-meta';

const META = {
  title: 'Intro call · Priya',
  description: 'A quick "hello" & <intro>',
  image: 'https://api.example.com/api/v1/public/priya/intro/og.png?v=abc',
  url: 'https://app.example.com/priya/intro',
  noindex: false,
};

const ok = (data: unknown) =>
  new Response(JSON.stringify({ success: true, data }), {
    headers: { 'Content-Type': 'application/json' },
  });

describe('shareMetaPath', () => {
  it('maps public profile and event pages to their meta endpoint', () => {
    expect(shareMetaPath('/priya')).toBe('/api/v1/public/priya/meta.json');
    expect(shareMetaPath('/priya/intro')).toBe('/api/v1/public/priya/intro/meta.json');
    expect(shareMetaPath('/Priya/intro/')).toBe('/api/v1/public/priya/intro/meta.json');
  });

  it.each([
    '/',
    '/app',
    '/app/bookings',
    '/auth/login',
    '/embed/priya/intro',
    '/a/b/c',
    '/x.js',
    '/p%20q',
  ])('skips %s', (path) => {
    expect(shareMetaPath(path)).toBeNull();
  });
});

describe('metaTags', () => {
  it('writes Open Graph, Twitter and canonical tags with values escaped', () => {
    const tags = metaTags(META);

    expect(tags).toContain('<meta property="og:title" content="Intro call · Priya">');
    expect(tags).toContain(
      '<meta property="og:description" content="A quick &quot;hello&quot; &amp; &lt;intro&gt;">',
    );
    expect(tags).toContain(`<meta property="og:image" content="${META.image}">`);
    expect(tags).toContain(`<meta property="og:url" content="${META.url}">`);
    expect(tags).toContain('<meta name="twitter:card" content="summary_large_image">');
    expect(tags).toContain(`<link rel="canonical" href="${META.url}">`);
    expect(tags).not.toContain('robots');
  });

  it('marks generic meta noindex and leaves out the image when there is none', () => {
    const tags = metaTags({ ...META, image: null, noindex: true });

    expect(tags).toContain('<meta name="robots" content="noindex">');
    expect(tags).not.toContain('og:image');
    expect(tags).toContain('<meta name="twitter:card" content="summary">');
  });
});

describe('loadShareMeta', () => {
  const load = (fetcher: (url: string, signal: AbortSignal) => Promise<Response>) =>
    loadShareMeta({ apiOrigin: 'https://api.example.com', pathname: '/priya/intro', fetcher });

  it('fetches the meta endpoint on the API origin', async () => {
    const fetcher = vi.fn(() => Promise.resolve(ok(META)));

    await expect(load(fetcher)).resolves.toEqual(META);
    expect(fetcher).toHaveBeenCalledWith(
      'https://api.example.com/api/v1/public/priya/intro/meta.json',
      expect.any(AbortSignal),
    );
  });

  it('never fetches for app pages', async () => {
    const fetcher = vi.fn(() => Promise.resolve(ok(META)));

    await expect(
      loadShareMeta({ apiOrigin: 'https://api.example.com', pathname: '/app', fetcher }),
    ).resolves.toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([
    ['a network error', () => Promise.reject(new Error('down'))],
    ['an error status', () => Promise.resolve(new Response('nope', { status: 500 }))],
    ['a non-JSON body', () => Promise.resolve(new Response('<html>'))],
    ['a failed envelope', () => Promise.resolve(ok(null))],
    ['a malformed payload', () => Promise.resolve(ok({ ...META, title: 3 }))],
    ['a non-http image', () => Promise.resolve(ok({ ...META, image: 'javascript:x' }))],
  ])('gives null on %s', async (_, fetcher) => {
    await expect(load(fetcher)).resolves.toBeNull();
  });

  it('gives up after the timeout', async () => {
    vi.useFakeTimers();
    try {
      const pending = loadShareMeta({
        apiOrigin: 'https://api.example.com',
        pathname: '/priya',
        timeoutMs: 50,
        fetcher: (_, signal) =>
          new Promise((_resolve, reject) => {
            signal.addEventListener('abort', () => {
              reject(new Error('aborted'));
            });
          }),
      });
      await vi.advanceTimersByTimeAsync(60);

      await expect(pending).resolves.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
