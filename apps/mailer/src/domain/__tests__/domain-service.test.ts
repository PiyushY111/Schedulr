import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import type { DnsRecord, DnsResolve } from '@scheduler/email-engine';
import { createTokenCipher, parseKeyring } from '@scheduler/shared/crypto';
import { truncateAll } from '@scheduler/testing';

import { createDkimKeyCache } from '../../dkim/key-cache';
import { createMailerRepository } from '../../repository';
import { generateDkimKeys } from '../dkim-keys';
import { createDomainService, DomainExistsError, DomainNotFoundError } from '../domain-service';
import { dkimSelfTest } from '../live-checks';

const DEV_KEYS = '1:ZGV2LW9ubHktdG9rZW4ta2V5LW5ldmVyLWluLXByb2Q=';
const NOW = Date.UTC(2026, 9, 4, 10);
const DAY_MS = 86_400_000;
const IDENTITY = { mailerIp: '203.0.113.10', heloHostname: 'mail.example.com' };

let prisma: PrismaClient;
const cipher = createTokenCipher(parseKeyring(DEV_KEYS, 1));

/** Publishes the records exactly as `domain:records` prints them. */
function zoneFrom(records: DnsRecord[]): DnsResolve {
  const zone = new Map<string, unknown[]>();
  for (const record of records) {
    const key = `${record.type} ${record.name}`;
    const answer =
      record.type === 'TXT'
        ? (record.strings ?? [record.value])
        : record.type === 'MX'
          ? { exchange: record.value.split(' ')[1], priority: Number(record.value.split(' ')[0]) }
          : record.value;
    zone.set(key, [...(zone.get(key) ?? []), answer]);
  }
  return (name, rrtype) => {
    const answer = zone.get(`${rrtype} ${name.toLowerCase()}`);
    return answer === undefined
      ? Promise.reject(Object.assign(new Error(`ENOTFOUND ${name}`), { code: 'ENOTFOUND' }))
      : Promise.resolve(answer);
  };
}

const service = (overrides: { resolve?: DnsResolve; now?: number } = {}) => {
  const generateKeys = vi.fn(generateDkimKeys);
  return {
    generateKeys,
    domains: createDomainService({
      repository: createMailerRepository(prisma),
      cipher,
      now: () => overrides.now ?? NOW,
      generateKeys,
      resolve: overrides.resolve ?? zoneFrom([]),
    }),
  };
};

beforeAll(() => {
  prisma = createPrismaClient({ url: inject('databaseUrl') });
});

afterAll(async () => {
  await prisma.$disconnect();
});

beforeEach(async () => {
  await truncateAll(prisma);
});

describe('addDomain', () => {
  it('stores encrypted keys with this year’s selectors, the bounce domain and warm-up start', async () => {
    const { domains } = service();

    const added = await domains.addDomain({
      domain: 'Example.com',
      ed25519: true,
      isDefault: true,
    });

    const row = await prisma.emailDomain.findUniqueOrThrow({ where: { domain: 'example.com' } });
    expect(row).toMatchObject({
      id: added.id,
      returnPathDomain: 'bounce.example.com',
      dkimSelector: 's2026a',
      ed25519Selector: 's2026e',
      isDefault: true,
      warmupStartedAt: new Date(NOW),
    });
    expect(row.encryptedDkimKey).not.toContain('PRIVATE KEY');
    expect(row.encryptedEd25519Key).not.toContain('PRIVATE KEY');
    expect(row.encryptedDkimKey).toMatch(/^v1\./);
  });

  it('keys decrypt with the token cipher and sign mail that verifies against the printed record', async () => {
    const { domains } = service();
    await domains.addDomain({ domain: 'example.com', ed25519: true, isDefault: true });
    const records = await domains.recordsFor('example.com', IDENTITY);
    const keys = await createDkimKeyCache({
      source: createMailerRepository(prisma),
      cipher,
      now: () => NOW,
      ed25519Enabled: true,
    }).keysFor('example.com');

    const result = await dkimSelfTest({ keys, resolve: zoneFrom(records), now: NOW });

    expect(keys.map((key) => key.algorithm)).toEqual(['rsa-sha256', 'ed25519-sha256']);
    expect(result).toMatchObject({ status: 'pass' });
  });

  it('accepts a custom selector and return path, and skips Ed25519 unless asked', async () => {
    const { domains } = service();

    await domains.addDomain({
      domain: 'example.com',
      selector: 'mail2026',
      returnPathDomain: 'rp.example.com',
      ed25519: false,
      isDefault: false,
    });

    expect(
      await prisma.emailDomain.findUniqueOrThrow({ where: { domain: 'example.com' } }),
    ).toMatchObject({
      dkimSelector: 'mail2026',
      returnPathDomain: 'rp.example.com',
      ed25519Selector: null,
      encryptedEd25519Key: null,
    });
  });

  it('refuses a second add for the same domain without generating another key', async () => {
    const { domains, generateKeys } = service();
    await domains.addDomain({ domain: 'example.com', ed25519: false, isDefault: true });

    await expect(
      domains.addDomain({ domain: 'EXAMPLE.com', ed25519: false, isDefault: true }),
    ).rejects.toThrow(DomainExistsError);

    expect(generateKeys).toHaveBeenCalledTimes(1);
    expect(await prisma.emailDomain.count()).toBe(1);
  });

  it('rejects malformed domains and selectors before touching the database', async () => {
    const { domains, generateKeys } = service();

    await expect(
      domains.addDomain({ domain: 'not a domain', ed25519: false, isDefault: true }),
    ).rejects.toThrow(/domain/i);
    await expect(
      domains.addDomain({
        domain: 'example.com',
        selector: 'bad selector',
        ed25519: false,
        isDefault: true,
      }),
    ).rejects.toThrow(/selector/i);
    expect(generateKeys).not.toHaveBeenCalled();
  });
});

describe('recordsFor', () => {
  it('prints the stored keys, deriving the Ed25519 one from its private key', async () => {
    const { domains } = service();
    await domains.addDomain({ domain: 'example.com', ed25519: true, isDefault: true });
    const row = await prisma.emailDomain.findUniqueOrThrow({ where: { domain: 'example.com' } });

    const records = await domains.recordsFor('example.com', IDENTITY);

    expect(records.find((record) => record.name === 's2026a._domainkey.example.com')?.value).toBe(
      `v=DKIM1; k=rsa; p=${row.dkimPublicKey}`,
    );
    expect(
      records.find((record) => record.name === 's2026e._domainkey.example.com')?.value,
    ).toMatch(/^v=DKIM1; k=ed25519; p=[A-Za-z0-9+/]{43}=$/);
    // Phase 10 M9: reports go to the bounce domain (its MX is the mailer).
    expect(records.find((record) => record.name === '_dmarc.example.com')?.value).toContain(
      'rua=mailto:dmarc@bounce.example.com',
    );
    expect(records.find((record) => record.name === '_smtp._tls.example.com')?.value).toBe(
      'v=TLSRPTv1; rua=mailto:tlsrpt@bounce.example.com',
    );
  });

  it('throws for an unknown domain', async () => {
    await expect(service().domains.recordsFor('nope.test', IDENTITY)).rejects.toThrow(
      DomainNotFoundError,
    );
  });
});

describe('check', () => {
  it('passes every row when DNS holds the printed records, and saves the result', async () => {
    const setup = service();
    await setup.domains.addDomain({ domain: 'example.com', ed25519: true, isDefault: true });
    const records = await setup.domains.recordsFor('example.com', IDENTITY);

    const results = await service({ resolve: zoneFrom(records) }).domains.check(
      'example.com',
      IDENTITY,
    );

    expect(results.map(({ check, status }) => [check, status])).toEqual([
      ['spf', 'pass'],
      ['spf-return-path', 'pass'],
      ['dkim', 'pass'],
      ['dkim-ed25519', 'pass'],
      ['dmarc', 'pass'],
      ['mx', 'pass'],
      ['ptr', 'pass'],
      ['self-test', 'pass'],
    ]);
    const row = await prisma.emailDomain.findUniqueOrThrow({ where: { domain: 'example.com' } });
    expect(row.checkedAt).toEqual(new Date(NOW));
    expect(row.checks).toMatchObject({ spf: { status: 'pass' }, 'self-test': { status: 'pass' } });
  });

  it('warns about p=none once the domain is past the DMARC grace period', async () => {
    const setup = service();
    await setup.domains.addDomain({ domain: 'example.com', ed25519: false, isDefault: true });
    const records = await setup.domains.recordsFor('example.com', IDENTITY);

    const results = await service({
      resolve: zoneFrom(records),
      now: NOW + 31 * DAY_MS,
    }).domains.check('example.com', IDENTITY);

    expect(results.find(({ check }) => check === 'dmarc')).toMatchObject({ status: 'warn' });
  });

  it('fails DKIM and the self-test when nothing is published yet', async () => {
    const { domains } = service();
    await domains.addDomain({ domain: 'example.com', ed25519: false, isDefault: true });

    const results = await domains.check('example.com', IDENTITY);

    expect(results.every(({ status }) => status === 'fail')).toBe(true);
  });
});
