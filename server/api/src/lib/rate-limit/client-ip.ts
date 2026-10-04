import { BlockList, isIP } from 'node:net';

import type { RequestHandler } from 'express';

const CF_CONNECTING_IP = 'cf-connecting-ip';
const IPV4_MAPPED = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i;

const unwrapMapped = (ip: string) => IPV4_MAPPED.exec(ip)?.[1] ?? ip;

const familyOf = (ip: string): 'ipv4' | 'ipv6' | undefined => {
  const version = isIP(ip);
  if (version === 4) return 'ipv4';
  if (version === 6) return 'ipv6';
  return undefined;
};

/**
 * `TRUSTED_PROXY_CIDRS`: the peers allowed to tell us the client IP through `CF-Connecting-IP`
 * (Cloudflare's published ranges, or the Caddy host when Caddy sits behind Cloudflare and passes
 * the header on). Undefined when unset: the header is then never trusted.
 */
export function parseTrustedRanges(csv: string | undefined): BlockList | undefined {
  const entries = (csv ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '');
  if (entries.length === 0) return undefined;

  const list = new BlockList();
  for (const entry of entries) {
    const [address = '', prefix] = entry.split('/');
    const family = familyOf(address);
    const bits = prefix === undefined ? undefined : Number(prefix);
    const maxBits = family === 'ipv4' ? 32 : 128;
    if (family === undefined || (bits !== undefined && !(bits >= 0 && bits <= maxBits))) {
      throw new Error(`TRUSTED_PROXY_CIDRS: "${entry}" is not an IP address or CIDR`);
    }
    if (bits === undefined) list.addAddress(address, family);
    else list.addSubnet(address, bits, family);
  }
  return list;
}

const isTrusted = (trusted: BlockList, peer: string) => {
  const address = unwrapMapped(peer);
  const family = familyOf(address);
  return family !== undefined && trusted.check(address, family);
};

/**
 * Sets `req.clientIp`. `CF-Connecting-IP` counts only when the socket peer is in the trusted
 * ranges (anyone else could send it); otherwise Express's `req.ip` (TRUST_PROXY hops) is used.
 * Registered first, so rate limits and logs all see the same address.
 */
export function resolveClientIp(trusted: BlockList | undefined): RequestHandler {
  return (req, _res, next) => {
    const peer = req.socket.remoteAddress;
    const forwarded = req.get(CF_CONNECTING_IP)?.trim();
    const fromEdge =
      trusted !== undefined &&
      peer !== undefined &&
      forwarded !== undefined &&
      familyOf(forwarded) !== undefined &&
      isTrusted(trusted, peer);
    const ip = fromEdge ? forwarded : (req.ip ?? peer);
    req.clientIp = ip === undefined ? undefined : unwrapMapped(ip);
    next();
  };
}
