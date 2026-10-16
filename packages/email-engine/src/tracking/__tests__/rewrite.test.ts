import { describe, expect, it } from 'vitest';

import { rewriteForTracking } from '../rewrite';
import type { RewriteOptions } from '../rewrite';

const options: RewriteOptions = {
  skipOrigins: ['https://scheduler.example.com', 'https://api.scheduler.example.com'],
  clickUrl: (index) => `https://api.scheduler.example.com/api/v1/email/t/c/tok${String(index)}`,
  pixelUrl: 'https://api.scheduler.example.com/api/v1/email/t/o/pix.gif',
};

const page = (body: string) => `<!DOCTYPE html><html><head></head><body>${body}</body></html>`;

describe('rewriteForTracking', () => {
  it('points external links at the click endpoint and remembers the original URLs', () => {
    // Arrange
    const html = page(
      '<p><a href="https://meet.google.com/abc-defg-hij" style="color:#2563eb">Join</a></p>' +
        '<p><a class="x" href="https://example.org/docs?a=1&amp;b=2">Docs</a></p>',
    );

    // Act
    const result = rewriteForTracking(html, options);

    // Assert
    expect(result.links).toEqual([
      { index: 0, url: 'https://meet.google.com/abc-defg-hij' },
      { index: 1, url: 'https://example.org/docs?a=1&b=2' },
    ]);
    expect(result.html).toContain(
      '<a href="https://api.scheduler.example.com/api/v1/email/t/c/tok0" style="color:#2563eb">',
    );
    expect(result.html).toContain(
      '<a class="x" href="https://api.scheduler.example.com/api/v1/email/t/c/tok1">',
    );
    expect(result.html).not.toContain('meet.google.com');
  });

  it('leaves token links, unsubscribe, mailto and tel untouched', () => {
    const untouched = [
      '<a href="https://scheduler.example.com/manage/7Fq2kLm9Xp4Rt8Vw1Yz3Ab">Manage</a>',
      '<a href="https://scheduler.example.com/verify-email?token=abc">Verify</a>',
      '<a href="https://api.scheduler.example.com/api/v1/email/unsubscribe/abc.def">Stop</a>',
      '<a href="mailto:asha@example.com">Email</a>',
      '<a href="tel:+15551234567">Call</a>',
      '<a href="#top">Top</a>',
      '<a name="anchor">No href</a>',
      '<a href="https://scheduler.example.com:443/feedback/tok">Feedback</a>',
    ].join('');

    const result = rewriteForTracking(page(untouched), options);

    expect(result.links).toEqual([]);
    expect(result.html).toContain(untouched);
  });

  it('skips hrefs that are not valid absolute URLs', () => {
    const result = rewriteForTracking(
      page('<a href="https://">Broken</a><a href="">Empty</a>'),
      options,
    );

    expect(result.links).toEqual([]);
  });

  it('injects exactly one open pixel just before </body>', () => {
    const result = rewriteForTracking(page('<p>Hi</p>'), options);

    const pixels = result.html.match(/<img /g) ?? [];
    expect(pixels).toHaveLength(1);
    expect(result.html).toMatch(
      /<p>Hi<\/p><img src="https:\/\/api\.scheduler\.example\.com\/api\/v1\/email\/t\/o\/pix\.gif" width="1" height="1" alt="" [^>]*\/><\/body><\/html>$/,
    );
  });

  it('appends the pixel when the HTML has no body tag', () => {
    const result = rewriteForTracking('<p>Fragment</p>', options);

    expect(result.html.startsWith('<p>Fragment</p><img src=')).toBe(true);
  });

  it('handles single-quoted and upper-case attributes', () => {
    const result = rewriteForTracking(
      page('<A HREF=\'https://zoom.us/j/123\' target="_blank">Zoom</A>'),
      options,
    );

    expect(result.links).toEqual([{ index: 0, url: 'https://zoom.us/j/123' }]);
    expect(result.html).toContain(
      '<A HREF="https://api.scheduler.example.com/api/v1/email/t/c/tok0" target="_blank">',
    );
  });

  it('does not treat data-href or similar attributes as the link', () => {
    const result = rewriteForTracking(
      page('<a data-href="https://evil.example/x" href="https://ok.example/y">Go</a>'),
      options,
    );

    expect(result.links).toEqual([{ index: 0, url: 'https://ok.example/y' }]);
    expect(result.html).toContain('data-href="https://evil.example/x"');
  });
});
