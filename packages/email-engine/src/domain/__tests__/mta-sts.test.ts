import { describe, expect, it } from 'vitest';

import type { DnsResolve } from '../dns-check';
import {
  checkMtaSts,
  checkTlsRpt,
  MtaStsFetchError,
  mxPatternMatches,
  parseMtaStsPolicy,
  renderMtaStsPolicy,
} from '../mta-sts';

type Zone = Record<string, unknown[]>;

const fakeResolver =
  (zone: Zone): DnsResolve =>
  (name, rrtype) => {
    const answer = zone[`${rrtype} ${name.toLowerCase()}`];
    if (answer !== undefined) return Promise.resolve(answer);
    return Promise.reject(Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' }));
  };

const POLICY = renderMtaStsPolicy({
  mode: 'enforce',
  mx: ['aspmx.l.google.com', '*.aspmx.l.google.com'],
  maxAge: 604_800,
});

const zone = (): Zone => ({
  'TXT _mta-sts.example.com': [['v=STSv1; id=20261013T120000']],
  'MX example.com': [
    { exchange: 'aspmx.l.google.com', priority: 1 },
    { exchange: 'alt1.aspmx.l.google.com', priority: 5 },
  ],
  'TXT _smtp._tls.example.com': [['v=TLSRPTv1; rua=mailto:tlsrpt@bounce.example.com']],
});

const deps = (
  z: Zone,
  fetchPolicy: (domain: string) => Promise<string> = () => Promise.resolve(POLICY),
) => ({
  resolve: fakeResolver(z),
  evaluateSpf: () => Promise.resolve('pass'),
  fetchPolicy,
});

describe('MTA-STS policy text', () => {
  it('renders RFC 8461 key: value lines with CRLF and parses back', () => {
    expect(POLICY).toBe(
      'version: STSv1\r\nmode: enforce\r\nmx: aspmx.l.google.com\r\nmx: *.aspmx.l.google.com\r\nmax_age: 604800\r\n',
    );
    expect(parseMtaStsPolicy(POLICY)).toEqual({
      policy: {
        version: 'STSv1',
        mode: 'enforce',
        mx: ['aspmx.l.google.com', '*.aspmx.l.google.com'],
        maxAge: 604_800,
      },
      problems: [],
    });
  });

  it('reports a wrong version, an unknown mode and a missing max_age', () => {
    expect(parseMtaStsPolicy('version: STSv2\nmode: strict\nmx: a.test\n').problems).toEqual([
      'version must be STSv1',
      'mode must be testing, enforce or none',
      'max_age is missing',
    ]);
  });

  it('matches mx patterns like RFC 8461 §4.1 (a wildcard covers exactly one label)', () => {
    expect(mxPatternMatches('*.aspmx.l.google.com', 'alt1.aspmx.l.google.com')).toBe(true);
    expect(mxPatternMatches('*.aspmx.l.google.com', 'aspmx.l.google.com')).toBe(false);
    expect(mxPatternMatches('*.example.com', 'a.b.example.com')).toBe(false);
    expect(mxPatternMatches('MX.Example.com', 'mx.example.com.')).toBe(true);
  });
});

describe('checkMtaSts', () => {
  it('passes a published, matching policy', async () => {
    expect(await checkMtaSts('example.com', deps(zone()))).toMatchObject({
      check: 'mta-sts',
      status: 'pass',
      detail: expect.stringMatching(/mode=enforce/),
    });
  });

  it('warns when MTA-STS is not set up at all (optional hardening)', async () => {
    const z = zone();
    delete z['TXT _mta-sts.example.com'];

    expect(await checkMtaSts('example.com', deps(z))).toMatchObject({ status: 'warn' });
  });

  it('fails when the record has no id=', async () => {
    const z = { ...zone(), 'TXT _mta-sts.example.com': [['v=STSv1']] };

    expect(await checkMtaSts('example.com', deps(z))).toMatchObject({
      status: 'fail',
      detail: expect.stringMatching(/id=/),
    });
  });

  it('fails with the reason when the policy cannot be fetched', async () => {
    const refused = () => Promise.reject(new MtaStsFetchError('redirect refused (301)'));

    expect(await checkMtaSts('example.com', deps(zone(), refused))).toMatchObject({
      status: 'fail',
      detail: expect.stringMatching(/redirect refused/),
    });
  });

  it('fails when a live MX host is not covered by the policy', async () => {
    const z = {
      ...zone(),
      'MX example.com': [{ exchange: 'mx.other-provider.test', priority: 1 }],
    };

    expect(await checkMtaSts('example.com', deps(z))).toMatchObject({
      status: 'fail',
      detail: expect.stringMatching(/mx\.other-provider\.test/),
    });
  });

  it('warns on a max_age below one day', async () => {
    const short = renderMtaStsPolicy({
      mode: 'testing',
      mx: ['*.aspmx.l.google.com', 'aspmx.l.google.com'],
      maxAge: 3600,
    });

    expect(
      await checkMtaSts(
        'example.com',
        deps(zone(), () => Promise.resolve(short)),
      ),
    ).toMatchObject({
      status: 'warn',
      detail: expect.stringMatching(/max_age/),
    });
  });
});

describe('checkTlsRpt', () => {
  it('passes v=TLSRPTv1 with a rua', async () => {
    expect(await checkTlsRpt('example.com', deps(zone()))).toMatchObject({
      check: 'tls-rpt',
      status: 'pass',
    });
  });

  it('warns when missing and fails without rua', async () => {
    const missing = zone();
    delete missing['TXT _smtp._tls.example.com'];
    const noRua = { ...zone(), 'TXT _smtp._tls.example.com': [['v=TLSRPTv1']] };

    expect(await checkTlsRpt('example.com', deps(missing))).toMatchObject({ status: 'warn' });
    expect(await checkTlsRpt('example.com', deps(noRua))).toMatchObject({ status: 'fail' });
  });
});
