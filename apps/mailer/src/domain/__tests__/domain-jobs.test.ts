import { describe, expect, it, vi } from 'vitest';

import type { CheckResult, DnsResolve, ResolveA } from '@scheduler/email-engine';

import type { StoredDkimKey } from '../../repository';
import { createDomainJobs } from '../domain-jobs';
import type { DomainJobsDeps } from '../domain-jobs';

const NOW = Date.UTC(2026, 9, 13, 5);
const DAY = 86_400_000;
const DOMAIN = { id: 'd1', domain: 'example.com' };
const NEW_KEY = 'MIIBnew';

const key = (overrides: Partial<StoredDkimKey>): StoredDkimKey => ({
  id: 'old',
  selector: 's2026a',
  publicKey: 'MIIBold',
  encryptedPrivateKey: 'v1.x',
  status: 'ACTIVE',
  retireAfter: null,
  ...overrides,
});

const pending = key({ id: 'new', selector: 's202610', publicKey: NEW_KEY, status: 'PENDING_DNS' });

/** A resolver that serves the pending key's TXT (or not). */
const resolver =
  (serves: boolean): DnsResolve =>
  (name) =>
    serves && name === 's202610._domainkey.example.com'
      ? Promise.resolve([[`v=DKIM1; k=rsa; p=${NEW_KEY}`]])
      : Promise.reject(Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' }));

function setup(options: {
  keys?: StoredDkimKey[];
  resolvers?: DnsResolve[];
  mailerIp?: string | undefined;
  resolveA?: ResolveA;
  activated?: boolean;
}) {
  const repository = {
    listDomains: vi.fn(() => Promise.resolve([DOMAIN])),
    findDomainName: vi.fn(() => Promise.resolve(DOMAIN.domain)),
    listDkimKeys: vi.fn(() => Promise.resolve(options.keys ?? [key({})])),
    activateDkimKey: vi.fn(() => Promise.resolve(options.activated ?? true)),
    retireDkimKey: vi.fn(() => Promise.resolve()),
    saveDomainChecks: vi.fn(() => Promise.resolve()),
  };
  const check = vi.fn<DomainJobsDeps['domains']['check']>(() => Promise.resolve([]));
  const clear = vi.fn();
  const logger = { info: vi.fn(), warn: vi.fn() };
  const jobs = createDomainJobs({
    repository,
    domains: { check },
    keyCache: { clear },
    resolvers: options.resolvers ?? [resolver(false), resolver(false)],
    resolveA:
      options.resolveA ??
      (() => Promise.reject(Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' }))),
    identity: {
      mailerIp: 'mailerIp' in options ? options.mailerIp : '203.0.113.10',
      heloHostname: 'mail.example.com',
    },
    dqsKey: undefined,
    now: () => NOW,
    logger,
  });
  return { jobs, repository, check, clear, logger };
}

const extraOf = (check: ReturnType<typeof setup>['check']): readonly CheckResult[] =>
  check.mock.calls[0]?.[2] ?? [];

describe('domain-check job (Phase 10 M9)', () => {
  it('checks every domain on the daily run, one domain on demand', async () => {
    const { jobs, check } = setup({});

    await jobs.domainCheck();
    await jobs.domainCheck('d1');

    expect(check).toHaveBeenCalledTimes(2);
    expect(check).toHaveBeenCalledWith(
      'example.com',
      { mailerIp: '203.0.113.10', heloHostname: 'mail.example.com' },
      [],
    );
  });

  it('keeps a new key pending while not every resolver serves it, and says so', async () => {
    const { jobs, repository, check } = setup({
      keys: [key({}), pending],
      resolvers: [resolver(true), resolver(false)],
    });

    await jobs.domainCheck('d1');

    expect(repository.activateDkimKey).not.toHaveBeenCalled();
    expect(extraOf(check)).toEqual([
      {
        check: 'dkim-rotation',
        status: 'warn',
        detail: 's202610 waiting for DNS: 1 of 2 resolvers serve it',
      },
    ]);
  });

  it('activates the new key once every resolver serves it, then drops cached keys', async () => {
    const { jobs, repository, clear, check } = setup({
      keys: [key({}), pending],
      resolvers: [resolver(true), resolver(true)],
    });

    await jobs.domainCheck('d1');

    expect(repository.activateDkimKey).toHaveBeenCalledWith({
      domainId: 'd1',
      keyId: 'new',
      retiring: ['old'],
      retireAfter: NOW + 7 * DAY,
      now: NOW,
    });
    expect(clear).toHaveBeenCalledTimes(1);
    expect(extraOf(check)).toEqual([
      { check: 'dkim-rotation', status: 'pass', detail: 's202610 is now the signing key' },
    ]);
  });

  it('does not clear the cache when the activation lost to a cancel', async () => {
    const { jobs, clear } = setup({
      keys: [key({}), pending],
      resolvers: [resolver(true), resolver(true)],
      activated: false,
    });

    await jobs.domainCheck('d1');

    expect(clear).not.toHaveBeenCalled();
  });

  it('retires an old key after its 7 days', async () => {
    const { jobs, repository } = setup({
      keys: [
        key({ id: 'new', selector: 's202610' }),
        key({ status: 'RETIRING', retireAfter: NOW - 1 }),
      ],
    });

    await jobs.domainCheck('d1');

    expect(repository.retireDkimKey).toHaveBeenCalledWith('old', NOW);
  });

  it('still moves the rotation on, but skips the DNS checks, without MAILER_PUBLIC_IP', async () => {
    const { jobs, repository, check, logger } = setup({
      keys: [key({}), pending],
      resolvers: [resolver(true), resolver(true)],
      mailerIp: undefined,
    });

    await jobs.domainCheck('d1');

    expect(repository.activateDkimKey).toHaveBeenCalled();
    expect(check).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalled();
  });

  it('ignores an on-demand check for a domain that no longer exists', async () => {
    const { jobs, repository, check } = setup({});
    repository.findDomainName.mockResolvedValueOnce(null as never);

    await jobs.domainCheck('gone');

    expect(check).not.toHaveBeenCalled();
  });
});

describe('blocklist-check job (Phase 10 M9)', () => {
  it('stores the blocklist results of every domain in the blocklist scope', async () => {
    const { jobs, repository } = setup({
      resolveA: (name) =>
        name === '10.113.0.203.bl.spamcop.net'
          ? Promise.resolve(['127.0.0.2'])
          : Promise.reject(Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' })),
    });

    await jobs.blocklistCheck();

    expect(repository.saveDomainChecks).toHaveBeenCalledWith(
      'd1',
      expect.objectContaining({
        'blocklist:bl.spamcop.net': expect.objectContaining({ status: 'fail' }) as unknown,
        'blocklist:zen.spamhaus.org': expect.objectContaining({ status: 'pass' }) as unknown,
      }),
      NOW,
      'blocklist',
    );
  });

  it('skips without MAILER_PUBLIC_IP (nothing to look up)', async () => {
    const { jobs, repository, logger } = setup({ mailerIp: undefined });

    await jobs.blocklistCheck();

    expect(repository.saveDomainChecks).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalled();
  });
});
