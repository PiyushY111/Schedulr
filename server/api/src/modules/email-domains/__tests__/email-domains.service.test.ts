import { describe, expect, it, vi } from 'vitest';

import { ConflictError, NotFoundError } from '../../../lib/errors';
import type { EmailDomainsRepository, StoredDomain } from '../email-domains.repository';
import { createEmailDomainsService } from '../email-domains.service';

const NOW = Date.UTC(2026, 9, 13, 12, 30, 5);
const ID = '0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90';
const RSA = `MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA${'Q'.repeat(348)}`;

const stored = (overrides: Partial<StoredDomain> = {}): StoredDomain => ({
  id: ID,
  domain: 'example.com',
  returnPathDomain: 'bounce.example.com',
  isDefault: true,
  checkedAt: NOW - 3_600_000,
  checks: {
    spf: { status: 'pass', detail: 'v=spf1 ip4:203.0.113.10 -all' },
    'blocklist:zen.spamhaus.org': { status: 'warn', detail: 'query refused' },
  },
  dkimSelector: 's2026a',
  dkimPublicKey: RSA,
  ed25519Selector: null,
  encryptedEd25519Key: null,
  mtaStsMode: 'testing',
  mtaStsPolicyId: null,
  mtaStsMx: [],
  warmupStartedAt: Date.UTC(2026, 9, 11, 9),
  warmupSchedule: null,
  keys: [
    {
      id: 'k1',
      selector: 's2026a',
      publicKey: RSA,
      status: 'ACTIVE',
      activatedAt: NOW - 90 * 86_400_000,
      retireAfter: null,
      retiredAt: null,
    },
  ],
  ...overrides,
});

function setup({
  domain = stored(),
  noMailerIp = false,
  deleted = true,
}: { domain?: StoredDomain | null; noMailerIp?: boolean; deleted?: boolean } = {}) {
  const repository: EmailDomainsRepository = {
    listDomains: vi.fn(() => Promise.resolve(domain === null ? [] : [domain])),
    findDomain: vi.fn(() => Promise.resolve(domain)),
    insertPendingKey: vi.fn(() => Promise.resolve()),
    deletePendingKey: vi.fn(() => Promise.resolve(deleted)),
    saveMtaSts: vi.fn(() => Promise.resolve()),
    findMtaStsPolicy: vi.fn(() =>
      Promise.resolve({ mode: 'enforce', mx: ['aspmx.l.google.com', '*.aspmx.l.google.com'] }),
    ),
    findDmarcRows: vi.fn(() =>
      Promise.resolve([
        { sourceIp: '203.0.113.10', count: 9, dkimResult: 'pass', spfResult: 'pass' },
        { sourceIp: '198.51.100.66', count: 1, dkimResult: 'fail', spfResult: 'fail' },
      ]),
    ),
    listDmarcReports: vi.fn(() =>
      Promise.resolve([
        {
          id: 'r1',
          orgName: 'google.com',
          reportId: '123',
          beginAt: Date.UTC(2026, 9, 12),
          endAt: Date.UTC(2026, 9, 13) - 1000,
          messages: 10,
        },
      ]),
    ),
    saveWarmupSchedule: vi.fn(() => Promise.resolve()),
  };
  const enqueueCheck = vi.fn(() => Promise.resolve());
  const warmupCounts = vi.fn((keys: readonly string[]) =>
    Promise.resolve(keys.map((key) => (key.includes(':gmail:') ? 37 : 0))),
  );
  const encrypt = vi.fn((plain: string, aad: string) => `enc(${aad}):${String(plain.length)}`);
  const service = createEmailDomainsService({
    repository,
    cipher: { encrypt, decrypt: () => '' },
    enqueueCheck,
    identity: {
      mailerIp: noMailerIp ? undefined : '203.0.113.10',
      heloHostname: 'mail.example.com',
    },
    generateKeyPair: () => ({ privateKey: 'PRIVATE-PEM', publicKey: 'NEWPUBLICKEY' }),
    warmupCounts,
    clock: { now: () => NOW },
  });
  return { service, repository, enqueueCheck, encrypt, warmupCounts };
}

describe('EmailDomainsService (Phase 10 M9)', () => {
  it('lists domains with their keys and MTA-STS settings', async () => {
    const { service } = setup();

    expect(await service.list()).toEqual([
      {
        id: ID,
        domain: 'example.com',
        returnPathDomain: 'bounce.example.com',
        isDefault: true,
        checkedAt: '2026-10-13T11:30:05Z',
        mtaSts: { mode: 'testing', policyId: null, mx: [] },
        dkimKeys: [
          {
            id: 'k1',
            selector: 's2026a',
            status: 'ACTIVE',
            activatedAt: '2026-07-15T12:30:05Z',
            retireAfter: null,
            retiredAt: null,
          },
        ],
      },
    ]);
  });

  describe('records', () => {
    it('prints the expected records, reports going to the bounce domain', async () => {
      const records = await setup().service.records(ID);

      expect(records.map((r) => r.name)).toContain('s2026a._domainkey.example.com');
      expect(records.find((r) => r.name === '_dmarc.example.com')?.value).toContain(
        'rua=mailto:dmarc@bounce.example.com',
      );
      expect(records.find((r) => r.name === '_smtp._tls.example.com')?.value).toBe(
        'v=TLSRPTv1; rua=mailto:tlsrpt@bounce.example.com',
      );
      expect(records.find((r) => r.type === 'PTR')?.value).toBe('mail.example.com');
    });

    it('adds the pending rotation key and the MTA-STS record once set up', async () => {
      const domain = stored({
        mtaStsPolicyId: '20261013T120000',
        mtaStsMx: ['aspmx.l.google.com'],
        keys: [
          ...stored().keys,
          {
            id: 'k2',
            selector: 's202610',
            publicKey: 'NEWKEY',
            status: 'PENDING_DNS',
            activatedAt: null,
            retireAfter: null,
            retiredAt: null,
          },
        ],
      });

      const records = await setup({ domain }).service.records(ID);

      expect(records.find((r) => r.name === 's202610._domainkey.example.com')?.value).toBe(
        'v=DKIM1; k=rsa; p=NEWKEY',
      );
      expect(records.find((r) => r.name === '_mta-sts.example.com')?.value).toBe(
        'v=STSv1; id=20261013T120000',
      );
    });

    it('says what is missing when the mailer IP is not configured', async () => {
      await expect(setup({ noMailerIp: true }).service.records(ID)).rejects.toThrow(
        /MAILER_PUBLIC_IP/,
      );
    });

    it('404s an unknown domain', async () => {
      await expect(setup({ domain: null }).service.records(ID)).rejects.toBeInstanceOf(
        NotFoundError,
      );
    });
  });

  it('serves the stored check results, DNS first, blocklists after', async () => {
    expect(await setup().service.checks(ID)).toEqual({
      checkedAt: '2026-10-13T11:30:05Z',
      checks: [
        { name: 'spf', status: 'pass', detail: 'v=spf1 ip4:203.0.113.10 -all' },
        { name: 'blocklist:zen.spamhaus.org', status: 'warn', detail: 'query refused' },
      ],
    });
  });

  it('queues a re-check for the mailer', async () => {
    const { service, enqueueCheck } = setup();

    await service.recheck(ID);

    expect(enqueueCheck).toHaveBeenCalledWith(ID);
  });

  describe('DKIM rotation', () => {
    it('stores a new RSA key, encrypted for its place, waiting for DNS', async () => {
      const { service, repository, encrypt } = setup();

      const rotation = await service.rotate(ID);

      expect(encrypt).toHaveBeenCalledWith('PRIVATE-PEM', `email-domain:${ID}:dkim:s202610`);
      expect(repository.insertPendingKey).toHaveBeenCalledWith({
        domainId: ID,
        selector: 's202610',
        publicKey: 'NEWPUBLICKEY',
        encryptedPrivateKey: `enc(email-domain:${ID}:dkim:s202610):11`,
      });
      expect(rotation).toEqual({
        selector: 's202610',
        record: expect.objectContaining({
          type: 'TXT',
          name: 's202610._domainkey.example.com',
          value: 'v=DKIM1; k=rsa; p=NEWPUBLICKEY',
        }) as unknown,
      });
    });

    it('refuses a second rotation while one is waiting for DNS', async () => {
      const domain = stored({
        keys: [
          ...stored().keys,
          {
            id: 'k2',
            selector: 's202610',
            publicKey: 'NEWKEY',
            status: 'PENDING_DNS',
            activatedAt: null,
            retireAfter: null,
            retiredAt: null,
          },
        ],
      });

      await expect(setup({ domain }).service.rotate(ID)).rejects.toBeInstanceOf(ConflictError);
    });

    it('cancels a pending key, and 404s when there is none', async () => {
      await expect(setup().service.cancelRotation(ID)).resolves.toBeUndefined();
      await expect(setup({ deleted: false }).service.cancelRotation(ID)).rejects.toBeInstanceOf(
        NotFoundError,
      );
    });
  });

  it('saves a new MTA-STS policy with a fresh id and returns the TXT to publish', async () => {
    const { service, repository } = setup();

    const view = await service.setMtaSts(ID, { mode: 'enforce', mx: ['aspmx.l.google.com'] });

    expect(repository.saveMtaSts).toHaveBeenCalledWith(ID, {
      mode: 'enforce',
      mx: ['aspmx.l.google.com'],
      policyId: '20261013T123005',
    });
    expect(view).toMatchObject({
      policyId: '20261013T123005',
      policyUrl: 'https://mta-sts.example.com/.well-known/mta-sts.txt',
      record: { name: '_mta-sts.example.com', value: 'v=STSv1; id=20261013T123005' },
    });
  });

  describe('policyFor (the hosted /.well-known/mta-sts.txt)', () => {
    it('serves the policy for mta-sts.<domain>', async () => {
      const { service, repository } = setup();

      const text = await service.policyFor('MTA-STS.Example.com');

      expect(repository.findMtaStsPolicy).toHaveBeenCalledWith('example.com');
      expect(text).toBe(
        'version: STSv1\r\nmode: enforce\r\nmx: aspmx.l.google.com\r\nmx: *.aspmx.l.google.com\r\nmax_age: 604800\r\n',
      );
    });

    it('serves nothing for other hosts or domains without a policy', async () => {
      const { service, repository } = setup();
      vi.mocked(repository.findMtaStsPolicy).mockResolvedValueOnce(null);

      expect(await service.policyFor('example.com')).toBe(null);
      expect(await service.policyFor('mta-sts.example.com')).toBe(null);
    });
  });

  describe('DMARC summary (Phase 10 M10)', () => {
    it('summarizes the last N days and lists the reports', async () => {
      const { service, repository } = setup();

      const summary = await service.dmarc(ID, 30);

      expect(repository.findDmarcRows).toHaveBeenCalledWith('example.com', NOW - 30 * 86_400_000);
      expect(summary).toMatchObject({
        days: 30,
        messages: 10,
        dkimPassRate: 0.9,
        sources: [
          { ip: '203.0.113.10', ours: true, spoofing: false },
          { ip: '198.51.100.66', ours: false, spoofing: true },
        ],
        reports: [{ orgName: 'google.com', beginAt: '2026-10-12T00:00:00Z', messages: 10 }],
      });
    });
  });

  describe('warm-up (Phase 10 M10)', () => {
    it('says which day it is, today’s cap and usage per provider group', async () => {
      const { service, warmupCounts } = setup();

      const view = await service.warmup(ID);

      expect(warmupCounts).toHaveBeenCalledWith([
        'warmup:example.com:gmail:2026-10-13',
        'warmup:example.com:outlook:2026-10-13',
        'warmup:example.com:yahoo:2026-10-13',
        'warmup:example.com:apple:2026-10-13',
        'warmup:example.com:other:2026-10-13',
      ]);
      expect(view).toMatchObject({
        startedAt: '2026-10-11T09:00:00Z',
        day: 3,
        cap: 200,
        nonTransactionalCap: 160,
        unlimitedFromDay: 28,
        isDefaultSchedule: true,
        usage: [
          { group: 'gmail', sent: 37 },
          { group: 'outlook', sent: 0 },
          { group: 'yahoo', sent: 0 },
          { group: 'apple', sent: 0 },
          { group: 'other', sent: 0 },
        ],
      });
    });

    it('saves an edited schedule', async () => {
      const { service, repository } = setup();
      const schedule = { steps: [{ day: 1, cap: 20 }], unlimitedFromDay: 10 };

      const view = await service.setWarmup(ID, { schedule });

      expect(repository.saveWarmupSchedule).toHaveBeenCalledWith(ID, schedule);
      expect(view).toMatchObject({ isDefaultSchedule: false, schedule, cap: 20 });
    });
  });
});
