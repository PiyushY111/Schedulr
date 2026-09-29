import { describe, expect, it } from 'vitest';

import { clientIp, ipKey, ipPrefix } from '../ip';

describe('clientIp', () => {
  it('returns req.ip (already resolved by Express trust proxy)', () => {
    expect(clientIp({ ip: '203.0.113.7', socket: {} })).toBe('203.0.113.7');
  });

  it('unwraps IPv4-mapped IPv6 addresses', () => {
    expect(clientIp({ ip: '::ffff:203.0.113.7', socket: {} })).toBe('203.0.113.7');
  });

  it('falls back to the socket address when Express could not determine one', () => {
    expect(clientIp({ ip: undefined, socket: { remoteAddress: '::ffff:10.0.0.9' } })).toBe(
      '10.0.0.9',
    );
    expect(clientIp({ ip: undefined, socket: {} })).toBeUndefined();
  });
});

describe('ipPrefix', () => {
  it.each([
    ['203.0.113.7', '203.0.113.0/24'],
    ['::ffff:10.1.2.3', '10.1.2.0/24'],
    ['2001:db8:abcd:12::1', '2001:db8:abcd::/48'],
    ['2001:DB8::1', '2001:db8:0::/48'],
    ['::1', '0:0:0::/48'],
    ['2001:0db8:0001:2:3:4:5:6', '2001:db8:1::/48'],
  ])('truncates %s to %s', (ip, prefix) => {
    expect(ipPrefix(ip)).toBe(prefix);
  });

  it.each(['', 'not-an-ip', '999.1.1.1'])('is undefined for %j', (ip) => {
    expect(ipPrefix(ip)).toBeUndefined();
  });
});

describe('ipKey (rate-limit key)', () => {
  it.each([
    ['203.0.113.7', '203.0.113.7'],
    ['::ffff:203.0.113.7', '203.0.113.7'],
    ['2001:db8:abcd:12:1:2:3:4', '2001:db8:abcd:12::/64'],
    ['2001:db8:abcd:12::ffff', '2001:db8:abcd:12::/64'],
  ])('keys %s as %s (IPv6 by /64, so one household cannot rotate addresses)', (ip, key) => {
    expect(ipKey({ ip, socket: {} })).toBe(key);
  });

  it('uses one shared "unknown" bucket rather than failing open', () => {
    expect(ipKey({ ip: undefined, socket: {} })).toBe('unknown');
  });
});
