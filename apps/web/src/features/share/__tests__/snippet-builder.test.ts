import { describe, expect, it } from 'vitest';

import {
  buildSnippet,
  DEFAULT_EMBED_OPTIONS,
  previewUrl,
  qrUrl,
  withUtm,
} from '../lib/snippet-builder.ts';
import type { EmbedOptions } from '../lib/snippet-builder.ts';

const URL_ = 'https://app.example.com/priya/intro';
const options = (overrides: Partial<EmbedOptions> = {}): EmbedOptions => ({
  ...DEFAULT_EMBED_OPTIONS,
  ...overrides,
});

/** Parses the snippet the way a browser would, so attribute values are checked after escaping. */
const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html');

describe('buildSnippet', () => {
  it('every mode loads the script from the app with the queue stub first', () => {
    for (const mode of ['inline', 'popup', 'badge'] as const) {
      const doc = parse(buildSnippet(URL_, options({ mode })));
      const scripts = [...doc.querySelectorAll('script')];

      expect(scripts[0]?.textContent).toContain('window.Schedulr');
      expect(scripts[1]?.getAttribute('src')).toBe('https://app.example.com/embed/v1/embed.js');
      expect(scripts[1]?.hasAttribute('async')).toBe(true);
    }
  });

  it('inline: a container with the booking URL and only the options that are set', () => {
    const plain = parse(buildSnippet(URL_, options())).querySelector('[data-scheduler-inline]');

    expect(plain?.getAttribute('data-url')).toBe(URL_);
    expect(plain?.hasAttribute('data-theme')).toBe(false);
    expect(plain?.hasAttribute('data-hide-details')).toBe(false);

    const set = parse(
      buildSnippet(URL_, options({ theme: 'dark', hideDetails: true })),
    ).querySelector('[data-scheduler-inline]');
    expect(set?.getAttribute('data-theme')).toBe('dark');
    expect(set?.hasAttribute('data-hide-details')).toBe(true);
  });

  it('popup: a button whose text is escaped', () => {
    const doc = parse(
      buildSnippet(URL_, options({ mode: 'popup', buttonText: '<b>Book</b> & "go"' })),
    );
    const button = doc.querySelector('button[data-scheduler-popup]');

    expect(button?.textContent).toBe('<b>Book</b> & "go"');
    expect(button?.querySelector('b')).toBeNull();
    expect(button?.getAttribute('type')).toBe('button');
  });

  it('escapes attribute values', () => {
    const tricky = 'https://app.example.com/priya/intro?utm_campaign=a"><script>x</script>';
    const doc = parse(buildSnippet(tricky, options()));

    expect(doc.querySelector('[data-scheduler-inline]')?.getAttribute('data-url')).toBe(tricky);
    expect(doc.querySelectorAll('script')).toHaveLength(2);
  });

  it('badge: one call with only the set options, safe inside a script tag', () => {
    const snippet = buildSnippet(
      URL_,
      options({ mode: 'badge', badgeText: 'Hi </script><img src=x>', badgeColor: '#4f46e5' }),
    );
    const doc = parse(snippet);
    const call = doc.querySelectorAll('script')[2]?.textContent ?? '';

    expect(doc.querySelectorAll('script')).toHaveLength(3);
    expect(doc.querySelector('img')).toBeNull();
    const args = /^Schedulr\('badge', (.*)\);$/.exec(call.trim())?.[1] ?? '';
    expect(JSON.parse(args)).toEqual({
      url: URL_,
      text: 'Hi </script><img src=x>',
      color: '#4f46e5',
    });
  });

  it('badge: theme, hidden details and a left position when chosen; bad colours dropped', () => {
    const call =
      parse(
        buildSnippet(
          URL_,
          options({
            mode: 'badge',
            theme: 'light',
            hideDetails: true,
            badgeText: '  ',
            badgeColor: 'red;}',
            badgePosition: 'bottom-left',
          }),
        ),
      ).querySelectorAll('script')[2]?.textContent ?? '';
    const args = /^Schedulr\('badge', (.*)\);$/.exec(call.trim())?.[1] ?? '';

    expect(JSON.parse(args)).toEqual({
      url: URL_,
      theme: 'light',
      hideDetails: true,
      position: 'bottom-left',
    });
  });
});

describe('withUtm', () => {
  it('adds the filled-in UTM fields only', () => {
    expect(withUtm(URL_, { source: 'newsletter', medium: '', campaign: 'oct launch' })).toBe(
      `${URL_}?utm_source=newsletter&utm_campaign=oct+launch`,
    );
    expect(withUtm(URL_, { source: ' ', medium: '', campaign: '' })).toBe(URL_);
  });
});

describe('qrUrl and previewUrl', () => {
  it('points the QR at the public API for the event', () => {
    expect(qrUrl('/api/v1', URL_, 'svg')).toBe('/api/v1/public/priya/intro/qr.svg');
    expect(qrUrl('https://api.example.com/api/v1/', URL_, 'png', 1024)).toBe(
      'https://api.example.com/api/v1/public/priya/intro/qr.png?size=1024',
    );
  });

  it('previews the embed page on the embed site with the chosen options', () => {
    const url = new URL(
      previewUrl(
        'https://embed.example.com',
        URL_,
        options({ theme: 'dark', hideDetails: true }),
        'https://app.example.com',
      ),
    );

    expect(url.origin + url.pathname).toBe('https://embed.example.com/embed/priya/intro');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      embed_host: 'https://app.example.com',
      theme: 'dark',
      hide_details: '1',
    });
  });
});
