import { generateKeyPairSync } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  checkBounceMx,
  checkDkim,
  checkDmarc,
  checkDomain,
  checkPtr,
  checkSpf,
  DMARC_NONE_GRACE_DAYS,
  overallStatus,
} from '../dns-check';
import type { DkimKeyToCheck, DnsResolve, DomainCheckInput, SpfEvaluator } from '../dns-check';

const IP = '203.0.113.10';
const HOST = 'mail.example.com';
const RSA_KEY = `MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA${'Q'.repeat(348)}`;

type Zone = Record<string, unknown[]>;

/** Answers `TYPE name` from the zone; anything else is NXDOMAIN, like node:dns. */
function fakeResolver(zone: Zone): DnsResolve {
  return (name, rrtype) => {
    const answer = zone[`${rrtype} ${name.toLowerCase()}`];
    if (answer !== undefined) return Promise.resolve(answer);
    return Promise.reject(
      Object.assign(new Error(`queryTxt ENOTFOUND ${name}`), { code: 'ENOTFOUND' }),
    );
  };
}

/** A stand-in for mailauth: passes when the published record names the IP. */
const fakeSpf =
  (resolve: DnsResolve): SpfEvaluator =>
  async ({ domain, ip }) => {
    const records = (await resolve(domain, 'TXT')) as string[][];
    return records.some((chunks) => chunks.join('').includes(`ip4:${ip}`)) ? 'pass' : 'fail';
  };

const goodZone = (): Zone => ({
  'TXT example.com': [[`v=spf1 ip4:${IP} -all`], ['google-site-verification=abc']],
  'TXT bounce.example.com': [[`v=spf1 ip4:${IP} -all`]],
  // Long DKIM keys arrive as several strings: they must be joined, not spaced.
  'TXT s2026a._domainkey.example.com': [
    [`v=DKIM1; k=rsa; p=${RSA_KEY.slice(0, 200)}`, RSA_KEY.slice(200)],
  ],
  'TXT _dmarc.example.com': [['v=DMARC1; p=quarantine; rua=mailto:dmarc@example.com']],
  'MX bounce.example.com': [{ exchange: HOST, priority: 10 }],
  [`A ${HOST}`]: [IP],
  'PTR 10.113.0.203.in-addr.arpa': [HOST],
});

const input = (overrides: Partial<DomainCheckInput> = {}): DomainCheckInput => ({
  domain: 'example.com',
  returnPathDomain: 'bounce.example.com',
  mailerIp: IP,
  heloHostname: HOST,
  dkimKeys: [{ selector: 's2026a', publicKey: RSA_KEY, label: 'dkim' }],
  domainAgeDays: 0,
  ...overrides,
});

const deps = (zone: Zone) => {
  const resolve = fakeResolver(zone);
  return { resolve, evaluateSpf: fakeSpf(resolve) };
};

describe('checkSpf', () => {
  const run = (zone: Zone) => checkSpf('example.com', input(), deps(zone));

  it('passes one record that authorises the mailer IP with -all', async () => {
    expect(await run(goodZone())).toMatchObject({ check: 'spf', status: 'pass' });
  });

  it('fails when there is no SPF record', async () => {
    const result = await run({ ...goodZone(), 'TXT example.com': [['unrelated']] });
    expect(result).toMatchObject({ status: 'fail', detail: expect.stringMatching(/no SPF/) });
  });

  it('fails on two SPF records (permerror at every receiver)', async () => {
    const zone = { ...goodZone(), 'TXT example.com': [[`v=spf1 ip4:${IP} -all`], ['v=spf1 -all']] };
    expect(await run(zone)).toMatchObject({
      status: 'fail',
      detail: expect.stringMatching(/2 SPF records/),
    });
  });

  it('warns on ~all (softfail), which receivers treat as a weak policy', async () => {
    const zone = { ...goodZone(), 'TXT example.com': [[`v=spf1 ip4:${IP} ~all`]] };
    expect(await run(zone)).toMatchObject({
      status: 'warn',
      detail: expect.stringMatching(/~all/),
    });
  });

  it('warns on ?all or no all at all, but accepts a redirect= without one', async () => {
    const neutral = { ...goodZone(), 'TXT example.com': [[`v=spf1 ip4:${IP} ?all`]] };
    const noAll = { ...goodZone(), 'TXT example.com': [[`v=spf1 ip4:${IP}`]] };
    const redirect = {
      ...goodZone(),
      'TXT example.com': [[`v=spf1 ip4:${IP} redirect=_spf.example.com`]],
      // A redirect= target without a record is a permerror (Phase 10 M9 lookup check).
      'TXT _spf.example.com': [['v=spf1 -all']],
    };

    expect(await run(neutral)).toMatchObject({ status: 'warn' });
    expect(await run(noAll)).toMatchObject({ status: 'warn' });
    expect(await run(redirect)).toMatchObject({ status: 'pass' });
  });

  it('fails on +all, which authorises everyone', async () => {
    const zone = { ...goodZone(), 'TXT example.com': [[`v=spf1 ip4:${IP} +all`]] };
    expect(await run(zone)).toMatchObject({
      status: 'fail',
      detail: expect.stringMatching(/\+all/),
    });
  });

  it('fails when the record does not include the mailer IP', async () => {
    const zone = { ...goodZone(), 'TXT example.com': [['v=spf1 ip4:198.51.100.7 -all']] };
    expect(await run(zone)).toMatchObject({
      status: 'fail',
      detail: expect.stringMatching(/evaluates to fail/),
    });
  });

  it('reports a DNS failure instead of throwing', async () => {
    const result = await checkSpf('example.com', input(), {
      resolve: () => Promise.reject(Object.assign(new Error('timeout'), { code: 'ETIMEOUT' })),
      evaluateSpf: () => Promise.resolve('pass'),
    });
    expect(result).toMatchObject({ status: 'fail', detail: expect.stringMatching(/ETIMEOUT/) });
  });

  it('fails when nested includes need more than 10 DNS lookups (Phase 10 M9)', async () => {
    const includes = Array.from({ length: 11 }, (_, i) => `include:p${String(i)}.test`).join(' ');
    const zone: Zone = {
      ...goodZone(),
      'TXT example.com': [[`v=spf1 ip4:${IP} ${includes} -all`]],
    };
    for (let i = 0; i < 11; i += 1) zone[`TXT p${String(i)}.test`] = [['v=spf1 -all']];

    expect(await run(zone)).toMatchObject({
      status: 'fail',
      detail: expect.stringMatching(/11 DNS lookups \(limit 10\)/),
    });
  });

  it('fails on an include loop', async () => {
    const zone = {
      ...goodZone(),
      'TXT example.com': [[`v=spf1 ip4:${IP} include:a.test -all`]],
      'TXT a.test': [['v=spf1 include:example.com -all']],
    };

    expect(await run(zone)).toMatchObject({
      status: 'fail',
      detail: expect.stringMatching(/include loop/),
    });
  });

  it('labels the return-path check separately', async () => {
    expect(
      await checkSpf('bounce.example.com', input(), deps(goodZone()), 'spf-return-path'),
    ).toMatchObject({ check: 'spf-return-path', status: 'pass' });
  });
});

describe('checkDkim', () => {
  const key: DkimKeyToCheck = { selector: 's2026a', publicKey: RSA_KEY, label: 'dkim' };

  it('passes when the multi-string TXT joins to the stored key', async () => {
    expect(await checkDkim('example.com', key, deps(goodZone()))).toMatchObject({
      check: 'dkim',
      status: 'pass',
    });
  });

  it('fails when the published key differs from the stored one', async () => {
    const zone = {
      ...goodZone(),
      'TXT s2026a._domainkey.example.com': [['v=DKIM1; k=rsa; p=AAAA']],
    };
    expect(await checkDkim('example.com', key, deps(zone))).toMatchObject({
      status: 'fail',
      detail: expect.stringMatching(/does not match/),
    });
  });

  it('fails when the selector has no record, or a revoked (empty) key', async () => {
    const missing = { ...goodZone() };
    delete missing['TXT s2026a._domainkey.example.com'];
    expect(await checkDkim('example.com', key, deps(missing))).toMatchObject({ status: 'fail' });

    const revoked = { ...goodZone(), 'TXT s2026a._domainkey.example.com': [['v=DKIM1; p=']] };
    expect(await checkDkim('example.com', key, deps(revoked))).toMatchObject({ status: 'fail' });
  });

  it('accepts a key pasted with quotes around each string (Phase 10 M9)', async () => {
    const quoted = `"v=DKIM1; k=rsa; p=${RSA_KEY.slice(0, 150)}" "${RSA_KEY.slice(150)}"`;
    const zone = { ...goodZone(), 'TXT s2026a._domainkey.example.com': [[quoted]] };
    expect(await checkDkim('example.com', key, deps(zone))).toMatchObject({ status: 'pass' });
  });

  it('fails when an RSA key is published with another k=', async () => {
    const zone = {
      ...goodZone(),
      'TXT s2026a._domainkey.example.com': [[`v=DKIM1; k=ed25519; p=${RSA_KEY}`]],
    };
    expect(await checkDkim('example.com', key, deps(zone))).toMatchObject({
      status: 'fail',
      detail: expect.stringMatching(/k=ed25519/),
    });
  });

  it('warns on an RSA key shorter than 2048 bits', async () => {
    const weak = generateKeyPairSync('rsa', { modulusLength: 1024 })
      .publicKey.export({ type: 'spki', format: 'der' })
      .toString('base64');
    const zone = { ...goodZone(), 'TXT s2026a._domainkey.example.com': [[`v=DKIM1; p=${weak}`]] };

    expect(await checkDkim('example.com', { ...key, publicKey: weak }, deps(zone))).toMatchObject({
      status: 'warn',
      detail: expect.stringMatching(/1024-bit/),
    });
  });

  it('ignores whitespace inside p= (some DNS panels insert it)', async () => {
    const spaced = `${RSA_KEY.slice(0, 100)} ${RSA_KEY.slice(100)}`;
    const zone = { ...goodZone(), 'TXT s2026a._domainkey.example.com': [[`v=DKIM1; p=${spaced}`]] };
    expect(await checkDkim('example.com', key, deps(zone))).toMatchObject({ status: 'pass' });
  });
});

describe('checkDmarc', () => {
  const run = (zone: Zone, domainAgeDays = 0) =>
    checkDmarc('example.com', domainAgeDays, deps(zone));

  it('passes an enforcing policy', async () => {
    expect(await run(goodZone())).toMatchObject({ check: 'dmarc', status: 'pass' });
  });

  it('fails when the record is missing or has no policy', async () => {
    const missing = { ...goodZone() };
    delete missing['TXT _dmarc.example.com'];
    expect(await run(missing)).toMatchObject({ status: 'fail' });
    expect(
      await run({ ...goodZone(), 'TXT _dmarc.example.com': [['v=DMARC1; rua=mailto:x@y.z']] }),
    ).toMatchObject({ status: 'fail', detail: expect.stringMatching(/p=/) });
  });

  it('accepts p=none during the ramp-up, then warns once the grace period is over', async () => {
    const zone = {
      ...goodZone(),
      'TXT _dmarc.example.com': [['v=DMARC1; p=none; rua=mailto:dmarc@example.com']],
    };

    expect(await run(zone, DMARC_NONE_GRACE_DAYS - 1)).toMatchObject({ status: 'pass' });
    expect(await run(zone, DMARC_NONE_GRACE_DAYS)).toMatchObject({
      status: 'warn',
      detail: expect.stringMatching(/quarantine/),
    });
  });
});

describe('checkDmarc reporting (Phase 10 M9)', () => {
  const RUA = 'dmarc@bounce.example.com';
  const run = (record: string, extra: Zone = {}) =>
    checkDmarc(
      'example.com',
      0,
      deps({ ...goodZone(), 'TXT _dmarc.example.com': [[record]], ...extra }),
      RUA,
    );

  it('passes when rua sends aggregate reports to our address, and reports alignment', async () => {
    expect(await run(`v=DMARC1; p=quarantine; rua=mailto:${RUA}; adkim=s; aspf=r`)).toMatchObject({
      status: 'pass',
      detail: expect.stringMatching(/adkim=s, aspf=r/),
    });
  });

  it('warns without rua (no aggregate reports at all)', async () => {
    expect(await run('v=DMARC1; p=quarantine')).toMatchObject({
      status: 'warn',
      detail: expect.stringMatching(/no rua=/),
    });
  });

  it('warns when rua leaves out our ingest address', async () => {
    expect(await run('v=DMARC1; p=quarantine; rua=mailto:reports@example.com')).toMatchObject({
      status: 'warn',
      detail: expect.stringMatching(new RegExp(RUA)),
    });
  });

  it('fails when an external rua domain has not authorised our reports', async () => {
    const record = `v=DMARC1; p=quarantine; rua=mailto:${RUA},mailto:agg@vendor.test`;

    expect(await run(record)).toMatchObject({
      status: 'fail',
      detail: expect.stringMatching(/example\.com\._report\._dmarc\.vendor\.test/),
    });
    expect(
      await run(record, { 'TXT example.com._report._dmarc.vendor.test': [['v=DMARC1']] }),
    ).toMatchObject({ status: 'pass' });
  });
});

describe('checkBounceMx', () => {
  it('passes when an MX host resolves to the mailer IP', async () => {
    expect(await checkBounceMx(input(), deps(goodZone()))).toMatchObject({
      check: 'mx',
      status: 'pass',
    });
  });

  it('fails when there is no MX, or it points elsewhere', async () => {
    const none = { ...goodZone() };
    delete none['MX bounce.example.com'];
    expect(await checkBounceMx(input(), deps(none))).toMatchObject({ status: 'fail' });

    const elsewhere = {
      ...goodZone(),
      'MX bounce.example.com': [{ exchange: 'mx.other.test', priority: 10 }],
      'A mx.other.test': ['198.51.100.7'],
    };
    expect(await checkBounceMx(input(), deps(elsewhere))).toMatchObject({
      status: 'fail',
      detail: expect.stringMatching(/mx\.other\.test/),
    });
  });
});

describe('checkPtr', () => {
  it('passes forward-confirmed reverse DNS (PTR = HELO name, its A = the IP)', async () => {
    expect(await checkPtr(input(), deps(goodZone()))).toMatchObject({
      check: 'ptr',
      status: 'pass',
    });
  });

  it('accepts a trailing dot and any case in the PTR answer', async () => {
    const zone = { ...goodZone(), 'PTR 10.113.0.203.in-addr.arpa': ['MAIL.Example.com.'] };
    expect(await checkPtr(input(), deps(zone))).toMatchObject({ status: 'pass' });
  });

  it('fails when the PTR names another host', async () => {
    const zone = { ...goodZone(), 'PTR 10.113.0.203.in-addr.arpa': ['vps-123.provider.test'] };
    expect(await checkPtr(input(), deps(zone))).toMatchObject({
      status: 'fail',
      detail: expect.stringMatching(/vps-123/),
    });
  });

  it('fails when there is no PTR', async () => {
    const zone = { ...goodZone() };
    delete zone['PTR 10.113.0.203.in-addr.arpa'];
    expect(await checkPtr(input(), deps(zone))).toMatchObject({ status: 'fail' });
  });

  it('fails when the HELO name does not resolve back to the IP', async () => {
    const zone = { ...goodZone(), [`A ${HOST}`]: ['198.51.100.7'] };
    expect(await checkPtr(input(), deps(zone))).toMatchObject({
      status: 'fail',
      detail: expect.stringMatching(/forward/),
    });
  });
});

describe('checkDomain', () => {
  it('runs every check in a fixed order', async () => {
    const results = await checkDomain(
      input({
        dkimKeys: [
          { selector: 's2026a', publicKey: RSA_KEY, label: 'dkim' },
          { selector: 's2026e', publicKey: 'E'.repeat(43), label: 'dkim-ed25519' },
        ],
      }),
      deps(goodZone()),
    );

    expect(results.map(({ check, status }) => [check, status])).toEqual([
      ['spf', 'pass'],
      ['spf-return-path', 'pass'],
      ['dkim', 'pass'],
      ['dkim-ed25519', 'fail'],
      ['dmarc', 'pass'],
      ['mx', 'pass'],
      ['ptr', 'pass'],
    ]);
  });
});

describe('overallStatus', () => {
  it('is the worst status of all results', () => {
    const result = (status: 'pass' | 'warn' | 'fail') =>
      ({ check: 'spf', status, detail: '' }) as const;

    expect(overallStatus([result('pass'), result('pass')])).toBe('pass');
    expect(overallStatus([result('pass'), result('warn')])).toBe('warn');
    expect(overallStatus([result('warn'), result('fail'), result('pass')])).toBe('fail');
  });
});
