import { describe, expect, it } from 'vitest';

import {
  buildDnsRecords,
  dkimTxtValue,
  reverseDnsName,
  splitTxt,
  TXT_STRING_MAX,
} from '../dns-records';
import type { DomainRecordsInput } from '../dns-records';

/** A 2048-bit RSA SPKI is 392 base64 chars: long enough to need splitting. */
const RSA_PUBLIC_KEY = `MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA${'Q'.repeat(348)}`;
const ED25519_PUBLIC_KEY = `${'A'.repeat(43)}=`;

const input = (overrides: Partial<DomainRecordsInput> = {}): DomainRecordsInput => ({
  domain: 'example.com',
  returnPathDomain: 'bounce.example.com',
  mailerIp: '203.0.113.10',
  mailerHost: 'mail.example.com',
  dkim: { selector: 's2026a', publicKey: RSA_PUBLIC_KEY },
  dmarcRua: 'dmarc@example.com',
  ...overrides,
});

describe('splitTxt', () => {
  it('keeps a short value as one string', () => {
    expect(splitTxt('v=spf1 -all')).toEqual(['v=spf1 -all']);
    expect(splitTxt('')).toEqual(['']);
  });

  it('splits a long value into strings of at most 255 chars that join back to the original', () => {
    const value = dkimTxtValue({ type: 'rsa', publicKey: RSA_PUBLIC_KEY });

    const strings = splitTxt(value);

    expect(value.length).toBeGreaterThan(TXT_STRING_MAX);
    expect(strings.length).toBeGreaterThan(1);
    expect(strings.every((part) => part.length <= TXT_STRING_MAX)).toBe(true);
    expect(strings.join('')).toBe(value);
  });
});

describe('dkimTxtValue', () => {
  it('publishes an RSA key as k=rsa', () => {
    expect(dkimTxtValue({ type: 'rsa', publicKey: 'abc' })).toBe('v=DKIM1; k=rsa; p=abc');
  });

  it('publishes an Ed25519 key as k=ed25519', () => {
    expect(dkimTxtValue({ type: 'ed25519', publicKey: ED25519_PUBLIC_KEY })).toBe(
      `v=DKIM1; k=ed25519; p=${ED25519_PUBLIC_KEY}`,
    );
  });
});

describe('reverseDnsName', () => {
  it('reverses the IPv4 octets under in-addr.arpa', () => {
    expect(reverseDnsName('203.0.113.10')).toBe('10.113.0.203.in-addr.arpa');
  });

  it('rejects anything but a dotted IPv4 address', () => {
    expect(() => reverseDnsName('2001:db8::1')).toThrow(/IPv4/);
    expect(() => reverseDnsName('203.0.113.256')).toThrow(/IPv4/);
  });
});

describe('buildDnsRecords', () => {
  it('lists the mailer A, PTR, both SPF records, bounce MX, DKIM and DMARC', () => {
    const records = buildDnsRecords(input());

    expect(records.map(({ type, name, value }) => ({ type, name, value }))).toEqual([
      { type: 'A', name: 'mail.example.com', value: '203.0.113.10' },
      { type: 'PTR', name: '10.113.0.203.in-addr.arpa', value: 'mail.example.com' },
      { type: 'TXT', name: 'example.com', value: 'v=spf1 ip4:203.0.113.10 -all' },
      { type: 'TXT', name: 'bounce.example.com', value: 'v=spf1 ip4:203.0.113.10 -all' },
      { type: 'MX', name: 'bounce.example.com', value: '10 mail.example.com' },
      {
        type: 'TXT',
        name: 's2026a._domainkey.example.com',
        value: `v=DKIM1; k=rsa; p=${RSA_PUBLIC_KEY}`,
      },
      {
        type: 'TXT',
        name: '_dmarc.example.com',
        value: 'v=DMARC1; p=none; rua=mailto:dmarc@example.com; adkim=r; aspf=r; fo=1',
      },
    ]);
  });

  it('gives every TXT record its split strings and every record a purpose', () => {
    const records = buildDnsRecords(input());

    const dkim = records.find((record) => record.name.includes('_domainkey'));
    expect(dkim?.strings?.join('')).toBe(dkim?.value);
    expect(dkim?.strings?.length).toBeGreaterThan(1);
    expect(records.every((record) => record.purpose.length > 0)).toBe(true);
    expect(records.filter((record) => record.type === 'TXT').every((r) => r.strings)).toBe(true);
  });

  it('adds the Ed25519 DKIM record when a second key exists', () => {
    const records = buildDnsRecords(
      input({ ed25519: { selector: 's2026e', publicKey: ED25519_PUBLIC_KEY } }),
    );

    expect(records).toContainEqual(
      expect.objectContaining({
        type: 'TXT',
        name: 's2026e._domainkey.example.com',
        value: `v=DKIM1; k=ed25519; p=${ED25519_PUBLIC_KEY}`,
      }),
    );
  });

  it('uses the DMARC policy it is given (the ramp-up moves none → quarantine → reject)', () => {
    const records = buildDnsRecords(input({ dmarcPolicy: 'reject' }));

    expect(records.find((record) => record.name === '_dmarc.example.com')?.value).toMatch(
      /^v=DMARC1; p=reject;/,
    );
  });
});
