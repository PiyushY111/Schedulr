import express from 'express';
import type { Request } from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { ipKey } from '../../ip';
import { parseTrustedRanges, resolveClientIp } from '../client-ip';

/** An app echoing the resolved key; `peer` fakes the socket address. */
function app(trusted: string | undefined, peer: string) {
  const server = express();
  server.use((req, _res, next) => {
    Object.defineProperty(req.socket, 'remoteAddress', { value: peer, configurable: true });
    next();
  });
  server.use(resolveClientIp(parseTrustedRanges(trusted)));
  server.get('/', (req: Request, res) => {
    res.json({ ip: req.clientIp, key: ipKey(req) });
  });
  return server;
}

describe('parseTrustedRanges', () => {
  it('accepts IPv4 and IPv6 CIDRs and bare addresses', () => {
    const ranges = parseTrustedRanges('173.245.48.0/20, 2400:cb00::/32,10.0.0.5');

    expect(ranges?.check('173.245.50.1', 'ipv4')).toBe(true);
    expect(ranges?.check('2400:cb00::1', 'ipv6')).toBe(true);
    expect(ranges?.check('10.0.0.5', 'ipv4')).toBe(true);
    expect(ranges?.check('8.8.8.8', 'ipv4')).toBe(false);
  });

  it('is undefined when nothing is configured', () => {
    expect(parseTrustedRanges(undefined)).toBeUndefined();
    expect(parseTrustedRanges(' ')).toBeUndefined();
  });

  it('rejects garbage', () => {
    expect(() => parseTrustedRanges('not-an-ip/8')).toThrow(/TRUSTED_PROXY_CIDRS/);
  });
});

describe('resolveClientIp', () => {
  it('ignores CF-Connecting-IP from an untrusted peer', async () => {
    const res = await request(app('10.0.0.0/8', '203.0.113.9'))
      .get('/')
      .set('CF-Connecting-IP', '198.51.100.1');

    expect(res.body.ip).toBe('203.0.113.9');
  });

  it('honours CF-Connecting-IP from a trusted peer', async () => {
    const res = await request(app('10.0.0.0/8', '10.1.2.3'))
      .get('/')
      .set('CF-Connecting-IP', '198.51.100.1');

    expect(res.body.ip).toBe('198.51.100.1');
  });

  it('ignores the header when no ranges are configured', async () => {
    const res = await request(app(undefined, '10.1.2.3'))
      .get('/')
      .set('CF-Connecting-IP', '198.51.100.1');

    expect(res.body.ip).toBe('10.1.2.3');
  });

  it('ignores a header that is not an IP address', async () => {
    const res = await request(app('10.0.0.0/8', '10.1.2.3'))
      .get('/')
      .set('CF-Connecting-IP', 'evil, 1.2.3.4');

    expect(res.body.ip).toBe('10.1.2.3');
  });

  it('matches an IPv4-mapped IPv6 peer against IPv4 ranges', async () => {
    const res = await request(app('10.0.0.0/8', '::ffff:10.1.2.3'))
      .get('/')
      .set('CF-Connecting-IP', '198.51.100.1');

    expect(res.body.ip).toBe('198.51.100.1');
  });

  it('groups a forwarded IPv6 client by /64', async () => {
    const res = await request(app('10.0.0.0/8', '10.1.2.3'))
      .get('/')
      .set('CF-Connecting-IP', '2001:db8:1:2:aaaa:bbbb:cccc:dddd');

    expect(res.body.key).toBe('2001:db8:1:2::/64');
  });
});
