import { describe, expect, it, vi } from 'vitest';

import { createMxResolver, MX_CACHE_TTL_MS, MX_NEGATIVE_TTL_MS, orderHosts } from '../mx-resolver';
import type { MxCache, MxHost, MxResult } from '../mx-resolver';

function memoryCache(): MxCache & { store: Map<string, [MxResult, number]> } {
  const store = new Map<string, [MxResult, number]>();
  return {
    store,
    get: (domain) => Promise.resolve(store.get(domain)?.[0] ?? null),
    set: (domain, result, ttl) => {
      store.set(domain, [result, ttl]);
      return Promise.resolve();
    },
  };
}

const dnsError = (code: string) => Object.assign(new Error(code), { code });
const resolverWith = (answer: MxHost[] | Error, cache = memoryCache()) => {
  const resolveMx = vi.fn(() =>
    answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer),
  );
  return {
    resolve: createMxResolver({ dns: { resolveMx }, cache, random: () => 0.5 }),
    resolveMx,
    cache,
  };
};

describe('MX resolution', () => {
  it('orders by priority and strips the trailing dot', async () => {
    const { resolve } = resolverWith([
      { exchange: 'mx2.example.org.', priority: 20 },
      { exchange: 'mx1.example.org.', priority: 10 },
    ]);

    expect(await resolve('Example.org')).toEqual({
      kind: 'hosts',
      hosts: [
        { exchange: 'mx1.example.org', priority: 10 },
        { exchange: 'mx2.example.org', priority: 20 },
      ],
    });
  });

  it('shuffles equal priorities (seeded)', () => {
    const hosts = [
      { exchange: 'a', priority: 10 },
      { exchange: 'b', priority: 10 },
    ];
    const values = [0.9, 0.1];

    expect(orderHosts(hosts, () => values.shift() ?? 0).map((host) => host.exchange)).toEqual([
      'b',
      'a',
    ]);
  });

  it('falls back to the domain itself without MX records (implicit MX)', async () => {
    expect(await resolverWith(dnsError('ENODATA')).resolve('example.org')).toEqual({
      kind: 'hosts',
      hosts: [{ exchange: 'example.org', priority: 0 }],
    });
    expect((await resolverWith([]).resolve('example.org')).kind).toBe('hosts');
  });

  it('reports null MX (RFC 7505)', async () => {
    expect(await resolverWith([{ exchange: '', priority: 0 }]).resolve('example.org')).toEqual({
      kind: 'null-mx',
    });
    expect(await resolverWith([{ exchange: '.', priority: 0 }]).resolve('example.org')).toEqual({
      kind: 'null-mx',
    });
  });

  it('reports NXDOMAIN, and temporary failures uncached', async () => {
    const nx = resolverWith(dnsError('ENOTFOUND'));
    const servfail = resolverWith(dnsError('ESERVFAIL'));

    expect(await nx.resolve('nope.example')).toEqual({ kind: 'nxdomain' });
    expect(nx.cache.store.get('nope.example')?.[1]).toBe(MX_NEGATIVE_TTL_MS);
    expect(await servfail.resolve('example.org')).toEqual({
      kind: 'temp-fail',
      error: 'ESERVFAIL',
    });
    expect(servfail.cache.store.size).toBe(0);
  });

  it('answers from the cache for 10 minutes', async () => {
    const { resolve, resolveMx, cache } = resolverWith([
      { exchange: 'mx.example.org', priority: 10 },
    ]);

    await resolve('example.org');
    await resolve('example.org');

    expect(resolveMx).toHaveBeenCalledOnce();
    expect(cache.store.get('example.org')?.[1]).toBe(MX_CACHE_TTL_MS);
  });

  it('a non-coded error is temporary', async () => {
    expect(await resolverWith(new Error('boom')).resolve('example.org')).toMatchObject({
      kind: 'temp-fail',
    });
  });
});
