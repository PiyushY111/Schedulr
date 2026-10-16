/** RFC 5321 §5.1 MX resolution, with RFC 7505 null MX and a short-lived cache. */

export interface MxHost {
  exchange: string;
  priority: number;
}

export type MxResult =
  | { kind: 'hosts'; hosts: MxHost[] }
  /** RFC 7505 `0 .`: the domain accepts no mail. */
  | { kind: 'null-mx' }
  /** NXDOMAIN: the domain does not exist (a hard bounce, like 5.1.2). */
  | { kind: 'nxdomain' }
  /** SERVFAIL, timeout, refused: try again later. */
  | { kind: 'temp-fail'; error: string };

export interface MxDns {
  resolveMx(domain: string): Promise<MxHost[]>;
}

export interface MxCache {
  get(domain: string): Promise<MxResult | null>;
  set(domain: string, result: MxResult, ttlMs: number): Promise<void>;
}

export const MX_CACHE_TTL_MS = 10 * 60_000;
export const MX_NEGATIVE_TTL_MS = 2 * 60_000;

const NO_RECORDS = new Set(['ENODATA']);
const NO_DOMAIN = new Set(['ENOTFOUND', 'NXDOMAIN']);

/** Priority order; equal priorities shuffled (RFC 5321 §5.1) so load spreads across hosts. */
export function orderHosts(hosts: readonly MxHost[], random: () => number = Math.random): MxHost[] {
  const keyed = hosts.map((host) => ({ host, tiebreak: random() }));
  keyed.sort((a, b) => a.host.priority - b.host.priority || a.tiebreak - b.tiebreak);
  return keyed.map(({ host }) => ({ ...host, exchange: host.exchange.replace(/\.$/, '') }));
}

const isNullMx = (hosts: readonly MxHost[]) =>
  hosts.length === 1 && (hosts[0]?.exchange === '' || hosts[0]?.exchange === '.');

export function createMxResolver(deps: { dns: MxDns; cache: MxCache; random?: () => number }) {
  async function lookup(domain: string): Promise<MxResult> {
    try {
      const hosts = await deps.dns.resolveMx(domain);
      if (isNullMx(hosts)) return { kind: 'null-mx' };
      // No MX records at all: the domain itself is the implicit MX (its A/AAAA).
      if (hosts.length === 0) return { kind: 'hosts', hosts: [{ exchange: domain, priority: 0 }] };
      return { kind: 'hosts', hosts: orderHosts(hosts, deps.random) };
    } catch (error) {
      const code = (error as { code?: unknown }).code;
      if (typeof code === 'string' && NO_RECORDS.has(code)) {
        return { kind: 'hosts', hosts: [{ exchange: domain, priority: 0 }] };
      }
      if (typeof code === 'string' && NO_DOMAIN.has(code)) return { kind: 'nxdomain' };
      return { kind: 'temp-fail', error: typeof code === 'string' ? code : String(error) };
    }
  }

  return async function resolveMx(domain: string): Promise<MxResult> {
    const key = domain.toLowerCase();
    const cached = await deps.cache.get(key);
    if (cached !== null) return cached;
    const result = await lookup(key);
    if (result.kind !== 'temp-fail') {
      await deps.cache.set(
        key,
        result,
        result.kind === 'hosts' ? MX_CACHE_TTL_MS : MX_NEGATIVE_TTL_MS,
      );
    }
    return result;
  };
}

export type ResolveMx = ReturnType<typeof createMxResolver>;

/** MxCache in Redis (`mx:<domain>`). */
export function createRedisMxCache(redis: {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, mode: 'PX', ttl: number): Promise<unknown>;
}): MxCache {
  return {
    async get(domain) {
      const value = await redis.get(`mx:${domain}`);
      return value === null ? null : (JSON.parse(value) as MxResult);
    },
    async set(domain, result, ttlMs) {
      await redis.set(`mx:${domain}`, JSON.stringify(result), 'PX', ttlMs);
    },
  };
}
