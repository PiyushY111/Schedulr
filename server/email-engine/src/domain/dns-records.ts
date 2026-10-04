/**
 * The DNS records a sending domain needs (Phase 7 M8). Pure: the CLI prints them, the runbook
 * explains them, and `dns-check` verifies what is live.
 */

/** RFC 1035 §3.3: one character-string in a TXT record holds at most 255 octets. */
export const TXT_STRING_MAX = 255;

export type DmarcPolicy = 'none' | 'quarantine' | 'reject';

export interface DnsRecord {
  purpose: string;
  name: string;
  type: 'A' | 'PTR' | 'TXT' | 'MX';
  value: string;
  /** TXT only: the value split into ≤ 255-char strings, as most DNS panels want it. */
  strings?: string[];
  note?: string;
}

export interface DkimPublicKey {
  selector: string;
  /** Base64: SPKI for RSA, the raw 32-byte key for Ed25519 (RFC 8463). */
  publicKey: string;
}

export interface DomainRecordsInput {
  domain: string;
  /** VERP envelope domain, e.g. bounce.example.com. */
  returnPathDomain: string;
  mailerIp: string;
  /** MAILER_HELO_HOSTNAME: the PTR target and the bounce MX host. */
  mailerHost: string;
  dkim: DkimPublicKey;
  ed25519?: DkimPublicKey | undefined;
  /** Mailbox for DMARC aggregate reports. */
  dmarcRua: string;
  /** Start at `none`; the runbook ramps to quarantine, then reject. */
  dmarcPolicy?: DmarcPolicy;
}

const BOUNCE_MX_PRIORITY = 10;
const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

export function splitTxt(value: string): string[] {
  const strings: string[] = [];
  for (let start = 0; start < value.length; start += TXT_STRING_MAX) {
    strings.push(value.slice(start, start + TXT_STRING_MAX));
  }
  return strings.length === 0 ? [''] : strings;
}

export function dkimTxtValue(key: { type: 'rsa' | 'ed25519'; publicKey: string }): string {
  return `v=DKIM1; k=${key.type}; p=${key.publicKey}`;
}

export const spfTxtValue = (mailerIp: string): string => `v=spf1 ip4:${mailerIp} -all`;

export const dkimRecordName = (selector: string, domain: string): string =>
  `${selector}._domainkey.${domain}`;

export const dmarcRecordName = (domain: string): string => `_dmarc.${domain}`;

export function dmarcTxtValue(rua: string, policy: DmarcPolicy): string {
  return `v=DMARC1; p=${policy}; rua=mailto:${rua}; adkim=r; aspf=r; fo=1`;
}

/** `203.0.113.10` → `10.113.0.203.in-addr.arpa`. */
export function reverseDnsName(ipv4: string): string {
  if (!IPV4.test(ipv4)) throw new Error(`Not an IPv4 address: ${ipv4}`);
  return `${ipv4.split('.').reverse().join('.')}.in-addr.arpa`;
}

const txt = (record: Omit<DnsRecord, 'type' | 'strings'>): DnsRecord => ({
  ...record,
  type: 'TXT',
  strings: splitTxt(record.value),
});

export function buildDnsRecords(input: DomainRecordsInput): DnsRecord[] {
  const { domain, returnPathDomain, mailerIp, mailerHost, dkim, ed25519 } = input;
  const spf = spfTxtValue(mailerIp);
  return [
    {
      purpose: 'Mailer host',
      name: mailerHost,
      type: 'A',
      value: mailerIp,
      note: 'Cloudflare: DNS only (grey cloud), never proxied.',
    },
    {
      purpose: 'Reverse DNS (set at the VPS provider)',
      name: reverseDnsName(mailerIp),
      type: 'PTR',
      value: mailerHost,
      note: 'Must equal MAILER_HELO_HOSTNAME, whose A record must point back at this IP.',
    },
    txt({
      purpose: 'SPF for the From domain',
      name: domain,
      value: spf,
      note: 'Merge into an existing SPF record: one v=spf1 record only, at most 10 DNS lookups.',
    }),
    txt({
      purpose: 'SPF for the return path (envelope sender)',
      name: returnPathDomain,
      value: spf,
    }),
    {
      purpose: 'Bounce MX (DSNs and feedback-loop reports)',
      name: returnPathDomain,
      type: 'MX',
      value: `${String(BOUNCE_MX_PRIORITY)} ${mailerHost}`,
    },
    txt({
      purpose: 'DKIM (RSA-2048)',
      name: dkimRecordName(dkim.selector, domain),
      value: dkimTxtValue({ type: 'rsa', publicKey: dkim.publicKey }),
    }),
    ...(ed25519 === undefined
      ? []
      : [
          txt({
            purpose: 'DKIM (Ed25519, second signature)',
            name: dkimRecordName(ed25519.selector, domain),
            value: dkimTxtValue({ type: 'ed25519', publicKey: ed25519.publicKey }),
          }),
        ]),
    txt({
      purpose: 'DMARC',
      name: dmarcRecordName(domain),
      value: dmarcTxtValue(input.dmarcRua, input.dmarcPolicy ?? 'none'),
      note: 'Ramp p=none → quarantine → reject after two clean weeks each (runbook §4).',
    }),
  ];
}
