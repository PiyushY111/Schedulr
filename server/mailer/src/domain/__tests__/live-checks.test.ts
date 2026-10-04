import { describe, expect, it } from 'vitest';

import type { DnsResolve } from '@scheduler/email-engine';

import { rsaKeyPair } from '../../dkim/__tests__/test-keys';
import type { DkimKey } from '../../dkim/sign';
import { createSpfEvaluator, dkimSelfTest } from '../live-checks';

const NOW = Date.UTC(2026, 9, 4, 10);
const IP = '203.0.113.10';

const zone =
  (records: Record<string, unknown[]>): DnsResolve =>
  (name, rrtype) => {
    const answer = records[`${rrtype} ${name.toLowerCase()}`];
    return answer === undefined
      ? Promise.reject(Object.assign(new Error(`ENOTFOUND ${name}`), { code: 'ENOTFOUND' }))
      : Promise.resolve(answer);
  };

describe('createSpfEvaluator (mailauth)', () => {
  it('passes the mailer IP named in the record, through include: too', async () => {
    const resolve = zone({
      'TXT example.com': [['v=spf1 include:_spf.example.com -all']],
      'TXT _spf.example.com': [[`v=spf1 ip4:${IP} -all`]],
    });

    const result = await createSpfEvaluator(resolve)({
      domain: 'example.com',
      ip: IP,
      helo: 'mail.example.com',
    });

    expect(result).toBe('pass');
  });

  it('fails an IP the record does not name', async () => {
    const resolve = zone({ 'TXT example.com': [['v=spf1 ip4:198.51.100.7 -all']] });

    const result = await createSpfEvaluator(resolve)({
      domain: 'example.com',
      ip: IP,
      helo: 'mail.example.com',
    });

    expect(result).toBe('fail');
  });
});

describe('dkimSelfTest', () => {
  const pair = rsaKeyPair();
  const key: DkimKey = {
    domain: 'example.com',
    selector: 's2026a',
    privateKey: pair.privateKey,
    algorithm: 'rsa-sha256',
  };

  it('passes when a signed probe verifies against the published key', async () => {
    const resolve = zone({
      'TXT s2026a._domainkey.example.com': [[`v=DKIM1; k=rsa; p=${pair.publicKey}`]],
    });

    expect(await dkimSelfTest({ keys: [key], resolve, now: NOW })).toMatchObject({
      check: 'self-test',
      status: 'pass',
    });
  });

  it('fails when the published key belongs to another private key', async () => {
    const resolve = zone({
      'TXT s2026a._domainkey.example.com': [[`v=DKIM1; k=rsa; p=${rsaKeyPair().publicKey}`]],
    });

    expect(await dkimSelfTest({ keys: [key], resolve, now: NOW })).toMatchObject({
      status: 'fail',
      detail: expect.stringMatching(/s2026a/),
    });
  });

  it('fails when there is no key to sign with', async () => {
    expect(await dkimSelfTest({ keys: [], resolve: zone({}), now: NOW })).toMatchObject({
      status: 'fail',
    });
  });
});
