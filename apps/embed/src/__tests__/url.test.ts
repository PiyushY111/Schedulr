import { describe, expect, it } from 'vitest';

import { bookingUrl, frameUrl } from '../url';

import { APP, FRAME, PAGE } from './helpers';

describe('bookingUrl', () => {
  it('accepts an https booking page on the app’s origin', () => {
    expect(bookingUrl(PAGE)?.pathname).toBe('/priya/intro');
  });

  it.each([
    ['plain http', 'http://app.example.com/priya/intro'],
    ['another site', 'https://evil.example/priya/intro'],
    ['a lookalike host', 'https://app.example.com.evil.example/priya/intro'],
    ['not an event page', `${APP}/app/bookings/x`],
    ['the profile page', `${APP}/priya`],
    ['not a URL', 'javascript:alert(1)'],
    ['not a string', 42],
  ])('rejects %s', (_name, value) => {
    expect(bookingUrl(value)).toBeNull();
  });
});

describe('frameUrl', () => {
  it('builds /embed/<user>/<event> with host, theme, details, prefill and UTM params', () => {
    const page = new URL(`${PAGE}?utm_source=blog&utm_campaign=fall&other=1`);

    const url = new URL(
      frameUrl(
        page,
        {
          url: PAGE,
          theme: 'dark',
          hideDetails: true,
          redirect: 'top',
          prefill: { name: 'Sam Lee', email: 'sam@x.dev' },
        },
        'https://host.example',
      ),
    );

    // The booking link is the app's; the frame comes from the embed site.
    expect(url.origin + url.pathname).toBe(`${FRAME}/embed/priya/intro`);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      utm_source: 'blog',
      utm_campaign: 'fall',
      embed_host: 'https://host.example',
      theme: 'dark',
      hide_details: '1',
      redirect: 'top',
      prefill_name: 'Sam Lee',
      prefill_email: 'sam@x.dev',
    });
  });
});
