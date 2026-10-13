import { describe, expect, it } from 'vitest';

import type { DnsResolve } from '../dns-check';
import { countSpfLookups, SPF_LOOKUP_LIMIT } from '../spf-lookups';

type Zone = Record<string, string>;

/** One SPF TXT per name; anything else is NXDOMAIN. */
const resolverFor =
  (zone: Zone): DnsResolve =>
  (name) => {
    const record = zone[name.toLowerCase()];
    if (record === undefined) {
      return Promise.reject(Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' }));
    }
    return Promise.resolve([[record], ['some-other=txt']]);
  };

describe('countSpfLookups', () => {
  it('counts nothing for ip4/ip6/all', async () => {
    const result = await countSpfLookups(
      'example.com',
      resolverFor({ 'example.com': 'v=spf1 ip4:203.0.113.10 ip6:2001:db8::1 -all' }),
    );

    expect(result).toEqual({ lookups: 0, problems: [] });
  });

  it('counts include, a, mx, ptr, exists and redirect, following includes', async () => {
    const result = await countSpfLookups(
      'example.com',
      resolverFor({
        'example.com':
          'v=spf1 a mx include:_spf.provider.test exists:%{i}.x.test ptr redirect=r.test',
        '_spf.provider.test': 'v=spf1 include:_inner.provider.test ip4:198.51.100.0/24 ~all',
        '_inner.provider.test': 'v=spf1 a:host.provider.test -all',
        'r.test': 'v=spf1 mx:mail.r.test -all',
      }),
    );

    // a, mx, include, exists, ptr, redirect (6) + include (1) + a: (1) + mx: (1)
    expect(result.lookups).toBe(9);
    expect(result.problems).toEqual([]);
  });

  it('flags more than 10 lookups (permerror at receivers)', async () => {
    const includes = Array.from({ length: 11 }, (_, i) => `include:p${String(i)}.test`).join(' ');
    const zone: Zone = { 'example.com': `v=spf1 ${includes} -all` };
    for (let i = 0; i < 11; i += 1) zone[`p${String(i)}.test`] = 'v=spf1 -all';

    const result = await countSpfLookups('example.com', resolverFor(zone));

    expect(SPF_LOOKUP_LIMIT).toBe(10);
    expect(result.lookups).toBe(11);
  });

  it('stops at an include loop and reports it', async () => {
    const result = await countSpfLookups(
      'example.com',
      resolverFor({
        'example.com': 'v=spf1 include:a.test -all',
        'a.test': 'v=spf1 include:b.test -all',
        'b.test': 'v=spf1 include:example.com -all',
      }),
    );

    expect(result.lookups).toBe(3);
    expect(result.problems).toEqual(['include loop at example.com']);
  });

  it('reports an include without an SPF record', async () => {
    const result = await countSpfLookups(
      'example.com',
      resolverFor({ 'example.com': 'v=spf1 include:gone.test -all' }),
    );

    expect(result.problems).toEqual(['include:gone.test has no SPF record']);
  });

  it('ignores qualifiers and case', async () => {
    const result = await countSpfLookups(
      'example.com',
      resolverFor({ 'example.com': 'V=SPF1 +A ~MX -INCLUDE:x.test ?all', 'x.test': 'v=spf1 -all' }),
    );

    expect(result.lookups).toBe(3);
  });
});
