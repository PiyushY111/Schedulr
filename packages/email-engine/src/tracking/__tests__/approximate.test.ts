import { describe, expect, it } from 'vitest';

import { approximateReason, PREFETCH_WINDOW_MS } from '../approximate';

const CHROME =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Safari/537.36';

describe('approximateReason', () => {
  it('trusts a normal browser hit well after the send', () => {
    expect(approximateReason({ userAgent: CHROME, sinceSentMs: 60_000 })).toBe(null);
  });

  it.each([
    [
      'Mozilla/5.0 (Windows NT 5.1; rv:11.0) Gecko Firefox/11.0 (via ggpht.com GoogleImageProxy)',
      'gmail_image_proxy',
    ],
    ['Mozilla/5.0', 'apple_privacy_proxy'],
    ['YahooMailProxy; https://help.yahoo.com/kb/yahoo-mail-proxy-SLN28749.html', 'yahoo_proxy'],
    ['Mozilla/5.0 (compatible; Barracuda Sentinel)', 'security_scanner'],
    ['Proofpoint URL Defense', 'security_scanner'],
    ['Mimecast-Url-Protect/1.0', 'security_scanner'],
    ['Mozilla/5.0 (compatible; bingbot/2.0)', 'security_scanner'],
    ['', 'no_user_agent'],
  ])('flags %s', (userAgent, reason) => {
    expect(approximateReason({ userAgent, sinceSentMs: 60_000 })).toBe(reason);
  });

  it('flags a hit within 2 seconds of the send (a scanner prefetching on delivery)', () => {
    expect(PREFETCH_WINDOW_MS).toBe(2_000);
    expect(approximateReason({ userAgent: CHROME, sinceSentMs: 1_500 })).toBe(
      'prefetch_on_delivery',
    );
    expect(approximateReason({ userAgent: CHROME, sinceSentMs: 2_500 })).toBe(null);
  });

  it('does not judge timing when the send time is unknown', () => {
    expect(approximateReason({ userAgent: CHROME, sinceSentMs: null })).toBe(null);
    expect(approximateReason({ userAgent: undefined, sinceSentMs: null })).toBe('no_user_agent');
  });
});
