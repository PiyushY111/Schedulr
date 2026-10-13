import { describe, expect, it } from 'vitest';

import type { DomainRecordView, EmailDomainView } from '@scheduler/shared';

import { checkNameFor, linkIn } from '../lib/record-checks.ts';

const domain: EmailDomainView = {
  id: 'd1',
  domain: 'example.com',
  returnPathDomain: 'bounce.example.com',
  isDefault: true,
  checkedAt: null,
  mtaSts: { mode: 'testing', policyId: null, mx: [] },
  dkimKeys: [
    {
      id: 'k1',
      selector: 's2026a',
      status: 'ACTIVE',
      activatedAt: null,
      retireAfter: null,
      retiredAt: null,
    },
    {
      id: 'k2',
      selector: 's202610',
      status: 'PENDING_DNS',
      activatedAt: null,
      retireAfter: null,
      retiredAt: null,
    },
  ],
};

const record = (type: DomainRecordView['type'], name: string): DomainRecordView => ({
  purpose: 'x',
  type,
  name,
  value: 'v',
});

describe('checkNameFor', () => {
  it('maps each record to the check that verifies it', () => {
    expect(
      [
        record('A', 'mail.example.com'),
        record('PTR', '10.113.0.203.in-addr.arpa'),
        record('TXT', 'example.com'),
        record('TXT', 'bounce.example.com'),
        record('MX', 'bounce.example.com'),
        record('TXT', 's2026a._domainkey.example.com'),
        record('TXT', 's202610._domainkey.example.com'),
        record('TXT', 's2026e._domainkey.example.com'),
        record('TXT', '_dmarc.example.com'),
        record('TXT', '_mta-sts.example.com'),
        record('TXT', '_smtp._tls.example.com'),
      ].map((r) => checkNameFor(r, domain)),
    ).toEqual([
      null,
      'ptr',
      'spf',
      'spf-return-path',
      'mx',
      'dkim',
      'dkim-rotation',
      'dkim-ed25519',
      'dmarc',
      'mta-sts',
      'tls-rpt',
    ]);
  });
});

describe('linkIn', () => {
  it('finds the delisting link in a blocklist detail', () => {
    expect(linkIn('203.0.113.10 listed: SBL. Delist: https://check.spamhaus.org/')).toBe(
      'https://check.spamhaus.org/',
    );
    expect(linkIn('not listed')).toBe(null);
  });
});
