import { isIPv4, isIPv6 } from 'node:net';

import type { Request } from 'express';

const IPV4_MAPPED = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i;
const IPV6_GROUPS = 8;
const IPV6_PREFIX_GROUPS = 3; // /48 for storage
const IPV6_KEY_GROUPS = 4; // /64: the usual per-household allocation
const UNKNOWN_IP = 'unknown';

const unwrapMapped = (ip: string) => IPV4_MAPPED.exec(ip)?.[1] ?? ip;

type IpSource = Pick<Request, 'ip'> & {
  clientIp?: string | undefined;
  socket: { remoteAddress?: string | undefined };
};

/**
 * The client address: `req.clientIp` when the resolver ran (it honours a trusted edge's
 * CF-Connecting-IP), else Express's `req.ip` (X-Forwarded-For per TRUST_PROXY).
 */
export function clientIp(req: IpSource): string | undefined {
  const ip = req.clientIp ?? req.ip ?? req.socket.remoteAddress;
  return ip === undefined ? undefined : unwrapMapped(ip);
}

function expandIpv6(ip: string): string[] {
  const [head = '', tail] = ip.toLowerCase().split('::');
  const left = head === '' ? [] : head.split(':');
  const right = tail === undefined || tail === '' ? [] : tail.split(':');
  const zeros = Array.from({ length: IPV6_GROUPS - left.length - right.length }, () => '0');
  return [...left, ...zeros, ...right].map((group) => group.replace(/^0+(?=.)/, ''));
}

/**
 * Coarse network prefix for storage (/24 IPv4, /48 IPv6), so full addresses are never persisted.
 * Undefined for anything that is not an IP address.
 */
export function ipPrefix(ip: string): string | undefined {
  const address = unwrapMapped(ip);
  if (isIPv4(address)) return `${address.split('.').slice(0, 3).join('.')}.0/24`;
  if (isIPv6(address)) return `${expandIpv6(address).slice(0, IPV6_PREFIX_GROUPS).join(':')}::/48`;
  return undefined;
}

/**
 * Rate-limit key for the client: full IPv4, IPv6 by /64 (one household cannot rotate through
 * its range). Unknown addresses share one bucket rather than escaping the limit.
 */
export function ipKey(req: IpSource): string {
  const ip = clientIp(req);
  if (ip === undefined) return UNKNOWN_IP;
  if (isIPv6(ip)) return `${expandIpv6(ip).slice(0, IPV6_KEY_GROUPS).join(':')}::/64`;
  return ip;
}
