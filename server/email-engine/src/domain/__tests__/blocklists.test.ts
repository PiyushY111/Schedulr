import { describe, expect, it } from 'vitest';

import {
  blocklistChecks,
  checkBlocklists,
  DNSBL_ZONES,
  dnsblQueryName,
  interpretDnsbl,
} from '../blocklists';
import type { ResolveA } from '../blocklists';

const IP = '203.0.113.10';

const answering =
  (answers: Record<string, string[] | Error>): ResolveA =>
  (name) => {
    const answer = answers[name];
    if (answer instanceof Error) return Promise.reject(answer);
    if (answer !== undefined) return Promise.resolve(answer);
    return Promise.reject(Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' }));
  };

describe('dnsblQueryName', () => {
  it('reverses an IP under the zone, and puts a domain in front of it', () => {
    expect(dnsblQueryName('zen.spamhaus.org', { ip: IP })).toBe('10.113.0.203.zen.spamhaus.org');
    expect(dnsblQueryName('dbl.spamhaus.org', { domain: 'Example.com' })).toBe(
      'example.com.dbl.spamhaus.org',
    );
  });

  it('uses the Spamhaus DQS zone when a key is configured', () => {
    expect(dnsblQueryName('zen.spamhaus.org', { ip: IP }, 'k3y')).toBe(
      '10.113.0.203.k3y.zen.dq.spamhaus.net',
    );
    expect(dnsblQueryName('b.barracudacentral.org', { ip: IP }, 'k3y')).toBe(
      '10.113.0.203.b.barracudacentral.org',
    );
  });
});

describe('interpretDnsbl', () => {
  it('reads 127.0.0.2 as listed, with the list’s meaning', () => {
    expect(interpretDnsbl('zen.spamhaus.org', ['127.0.0.2'])).toEqual({
      status: 'listed',
      meaning: 'SBL (spam source)',
    });
    expect(interpretDnsbl('zen.spamhaus.org', ['127.0.0.11'])).toMatchObject({
      status: 'listed',
      meaning: expect.stringMatching(/PBL/) as string,
    });
  });

  it('reads 127.255.255.252–255 as refused (public resolver or rate limit), never as listed', () => {
    for (const code of ['127.255.255.252', '127.255.255.254', '127.255.255.255']) {
      expect(interpretDnsbl('zen.spamhaus.org', [code]).status).toBe('unknown');
    }
  });

  it('reads an answer outside 127/8 (a resolver rewriting NXDOMAIN) as unknown', () => {
    expect(interpretDnsbl('bl.spamcop.net', ['198.51.100.7']).status).toBe('unknown');
  });

  it('reads SURBL 127.0.0.1 as access blocked, and its bitmask otherwise', () => {
    expect(interpretDnsbl('multi.surbl.org', ['127.0.0.1']).status).toBe('unknown');
    expect(interpretDnsbl('multi.surbl.org', ['127.0.0.24'])).toEqual({
      status: 'listed',
      meaning: 'phishing, malware',
    });
  });
});

describe('checkBlocklists', () => {
  it('queries every IP list for the IP and every domain list for the domain', async () => {
    const queried: string[] = [];
    const resolve: ResolveA = (name) => {
      queried.push(name);
      return Promise.reject(Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' }));
    };

    const results = await checkBlocklists({ ip: IP, domain: 'example.com' }, resolve);

    expect(results.map((r) => r.zone)).toEqual(DNSBL_ZONES.map((z) => z.zone));
    expect(results.every((r) => r.status === 'clear')).toBe(true);
    expect(queried).toContain('10.113.0.203.zen.spamhaus.org');
    expect(queried).toContain('example.com.multi.surbl.org');
  });

  it('marks NXDOMAIN clear, 127.0.0.2 listed and a timeout unknown', async () => {
    const results = await checkBlocklists(
      { ip: IP, domain: 'example.com' },
      answering({
        '10.113.0.203.bl.spamcop.net': ['127.0.0.2'],
        '10.113.0.203.zen.spamhaus.org': ['127.255.255.254'],
        '10.113.0.203.psbl.surriel.com': Object.assign(new Error('timeout'), { code: 'ETIMEOUT' }),
      }),
    );
    const byZone = Object.fromEntries(results.map((r) => [r.zone, r.status]));

    expect(byZone).toMatchObject({
      'bl.spamcop.net': 'listed',
      'zen.spamhaus.org': 'unknown',
      'psbl.surriel.com': 'unknown',
      'b.barracudacentral.org': 'clear',
    });
  });
});

describe('blocklistChecks', () => {
  it('stores listed as fail (M7 alerts), clear as pass and unknown as warn, with delisting links', async () => {
    const results = await checkBlocklists(
      { ip: IP, domain: 'example.com' },
      answering({
        '10.113.0.203.bl.spamcop.net': ['127.0.0.2'],
        '10.113.0.203.zen.spamhaus.org': ['127.255.255.254'],
      }),
    );

    const stored = blocklistChecks(results);

    expect(stored['blocklist:bl.spamcop.net']).toEqual({
      status: 'fail',
      detail: expect.stringMatching(/203\.0\.113\.10 listed.*spamcop\.net\/bl\.shtml/) as string,
    });
    expect(stored['blocklist:zen.spamhaus.org']?.status).toBe('warn');
    expect(stored['blocklist:b.barracudacentral.org']?.status).toBe('pass');
  });
});
