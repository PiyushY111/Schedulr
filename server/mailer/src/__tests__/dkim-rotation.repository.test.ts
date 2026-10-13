import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import { truncateAll } from '@scheduler/testing';

import { createMailerRepository } from '../repository';

/** Phase 10 M9 against Postgres: key rows, the one-ACTIVE index and the signing columns. */
let prisma: PrismaClient;
const NOW = Date.UTC(2026, 9, 13, 5);
const DAY = 86_400_000;

beforeAll(() => {
  prisma = createPrismaClient({ url: inject('databaseUrl') });
});

afterAll(async () => {
  await prisma.$disconnect();
});

beforeEach(async () => {
  await truncateAll(prisma);
});

async function domainWithPending() {
  const repository = createMailerRepository(prisma);
  const created = await repository.createDomain({
    id: crypto.randomUUID(),
    domain: 'example.com',
    returnPathDomain: 'bounce.example.com',
    dkimSelector: 's2026a',
    encryptedDkimKey: 'v1.old',
    dkimPublicKey: 'OLDKEY',
    ed25519Selector: null,
    encryptedEd25519Key: null,
    isDefault: true,
    warmupStartedAt: NOW - 30 * DAY,
  });
  if (created === null) throw new Error('not created');
  const pending = await prisma.dkimKey.create({
    data: {
      domainId: created.id,
      selector: 's202610',
      publicKey: 'NEWKEY',
      encryptedPrivateKey: 'v1.new',
      status: 'PENDING_DNS',
    },
  });
  const [active] = (await repository.listDkimKeys(created.id)).filter((k) => k.status === 'ACTIVE');
  if (active === undefined) throw new Error('no active key');
  return { repository, domainId: created.id, pendingId: pending.id, activeId: active.id };
}

describe('DKIM rotation repository', () => {
  it('creates the first key as ACTIVE when a domain is added', async () => {
    const { repository, domainId } = await domainWithPending();

    const keys = await repository.listDkimKeys(domainId);

    expect(keys.map((k) => [k.selector, k.status])).toEqual([
      ['s2026a', 'ACTIVE'],
      ['s202610', 'PENDING_DNS'],
    ]);
  });

  it('activates in one step: old key RETIRING, new key ACTIVE and the signing key', async () => {
    const { repository, domainId, pendingId, activeId } = await domainWithPending();

    const done = await repository.activateDkimKey({
      domainId,
      keyId: pendingId,
      retiring: [activeId],
      retireAfter: NOW + 7 * DAY,
      now: NOW,
    });

    expect(done).toBe(true);
    const keys = await prisma.dkimKey.findMany({ orderBy: { createdAt: 'asc' } });
    expect(keys.map((k) => k.status)).toEqual(['RETIRING', 'ACTIVE']);
    expect(keys[0]?.retireAfter).toEqual(new Date(NOW + 7 * DAY));
    const domain = await prisma.emailDomain.findUniqueOrThrow({ where: { id: domainId } });
    expect(domain).toMatchObject({
      dkimSelector: 's202610',
      dkimPublicKey: 'NEWKEY',
      encryptedDkimKey: 'v1.new',
    });
  });

  it('refuses a second ACTIVE key (partial unique index)', async () => {
    const { pendingId } = await domainWithPending();

    await expect(
      prisma.dkimKey.update({ where: { id: pendingId }, data: { status: 'ACTIVE' } }),
    ).rejects.toThrow();
  });

  it('does nothing when the pending key was cancelled meanwhile', async () => {
    const { repository, domainId, pendingId, activeId } = await domainWithPending();
    await prisma.dkimKey.delete({ where: { id: pendingId } });

    const done = await repository.activateDkimKey({
      domainId,
      keyId: pendingId,
      retiring: [activeId],
      retireAfter: NOW + 7 * DAY,
      now: NOW,
    });

    expect(done).toBe(false);
    expect((await prisma.dkimKey.findUniqueOrThrow({ where: { id: activeId } })).status).toBe(
      'ACTIVE',
    );
  });

  it('retires a RETIRING key and wipes its private key', async () => {
    const { repository, domainId, pendingId, activeId } = await domainWithPending();
    await repository.activateDkimKey({
      domainId,
      keyId: pendingId,
      retiring: [activeId],
      retireAfter: NOW,
      now: NOW,
    });

    await repository.retireDkimKey(activeId, NOW + DAY);

    expect(await prisma.dkimKey.findUniqueOrThrow({ where: { id: activeId } })).toMatchObject({
      status: 'RETIRED',
      encryptedPrivateKey: '',
      retiredAt: new Date(NOW + DAY),
    });
  });

  it('keeps blocklist rows when a DNS run saves its checks', async () => {
    const { repository, domainId } = await domainWithPending();
    await repository.saveDomainChecks(
      domainId,
      { 'blocklist:zen.spamhaus.org': { status: 'fail', detail: 'listed' } },
      NOW,
      'blocklist',
    );

    await repository.saveDomainChecks(domainId, { spf: { status: 'pass', detail: '' } }, NOW);

    const row = await prisma.emailDomain.findUniqueOrThrow({ where: { id: domainId } });
    expect(row.checks).toEqual({
      'blocklist:zen.spamhaus.org': { status: 'fail', detail: 'listed' },
      spf: { status: 'pass', detail: '' },
    });
  });
});
