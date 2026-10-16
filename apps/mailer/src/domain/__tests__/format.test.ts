import { describe, expect, it } from 'vitest';

import { buildDnsRecords } from '@scheduler/email-engine';

import { formatChecks, formatRecords } from '../format';

describe('formatRecords', () => {
  it('prints each record with its name, type and the quoted strings to paste', () => {
    const records = buildDnsRecords({
      domain: 'example.com',
      returnPathDomain: 'bounce.example.com',
      mailerIp: '203.0.113.10',
      mailerHost: 'mail.example.com',
      dkim: { selector: 's2026a', publicKey: 'K'.repeat(392) },
      dmarcRua: 'dmarc@example.com',
    });

    const text = formatRecords(records);

    expect(text).toContain('mail.example.com  A  203.0.113.10');
    expect(text).toContain('bounce.example.com  MX  10 mail.example.com');
    expect(text).toMatch(
      /s2026a\._domainkey\.example\.com {2}TXT\n {4}"v=DKIM1; k=rsa; p=K+"\n {4}"K+"/,
    );
    expect(text).toContain('Cloudflare: DNS only');
  });
});

describe('formatChecks', () => {
  it('prints one aligned row per check and the overall status last', () => {
    const text = formatChecks([
      { check: 'spf', status: 'pass', detail: 'v=spf1 ip4:203.0.113.10 -all' },
      { check: 'dmarc', status: 'warn', detail: 'p=none after 40 days' },
      { check: 'self-test', status: 'fail', detail: 's=s2026a: fail' },
    ]);

    expect(text.split('\n')).toEqual([
      'spf        PASS  v=spf1 ip4:203.0.113.10 -all',
      'dmarc      WARN  p=none after 40 days',
      'self-test  FAIL  s=s2026a: fail',
      '',
      'Overall: FAIL',
    ]);
  });
});
