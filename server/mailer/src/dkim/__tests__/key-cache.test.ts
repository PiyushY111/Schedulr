import { describe, expect, it, vi } from 'vitest';

import { createDkimKeyCache, dkimKeyAad } from '../key-cache';
import type { DomainKeyRecord } from '../key-cache';

const record: DomainKeyRecord = {
  id: 'dom-1',
  domain: 'example.com',
  dkimSelector: 's2026a',
  encryptedDkimKey: 'enc-rsa',
  ed25519Selector: 's2026e',
  encryptedEd25519Key: 'enc-ed',
};

function setup({
  ed25519Enabled = false,
  found = record,
}: { ed25519Enabled?: boolean; found?: DomainKeyRecord | null } = {}) {
  let now = 0;
  const source = { findDomain: vi.fn().mockResolvedValue(found) };
  const cipher = { decrypt: vi.fn((token: string, aad: string) => `pem(${token}|${aad})`) };
  const cache = createDkimKeyCache({ source, cipher, now: () => now, ed25519Enabled });
  return { cache, source, cipher, advance: (ms: number) => (now += ms) };
}

describe('dkim key cache', () => {
  it('decrypts the RSA key with its AAD (Phase 7 D3)', async () => {
    const { cache } = setup();

    expect(await cache.keysFor('Example.COM')).toEqual([
      {
        domain: 'example.com',
        selector: 's2026a',
        privateKey: `pem(enc-rsa|${dkimKeyAad('dom-1', 's2026a')})`,
        algorithm: 'rsa-sha256',
      },
    ]);
    expect(dkimKeyAad('dom-1', 's2026a')).toBe('email-domain:dom-1:dkim:s2026a');
  });

  it('adds the ed25519 key only when enabled', async () => {
    expect(
      (await setup({ ed25519Enabled: true }).cache.keysFor('example.com')).map((k) => k.algorithm),
    ).toEqual(['rsa-sha256', 'ed25519-sha256']);
    expect(
      await setup({
        ed25519Enabled: true,
        found: { ...record, encryptedEd25519Key: null },
      }).cache.keysFor('example.com'),
    ).toHaveLength(1);
  });

  it('decrypts once per 10 minutes, then again', async () => {
    const { cache, cipher, advance } = setup();

    await cache.keysFor('example.com');
    await cache.keysFor('example.com');
    advance(10 * 60_000);
    await cache.keysFor('example.com');

    expect(cipher.decrypt).toHaveBeenCalledTimes(2);
  });

  it('returns no keys for an unknown domain', async () => {
    expect(await setup({ found: null }).cache.keysFor('nope.test')).toEqual([]);
  });

  it('clear() forgets every decrypted key', async () => {
    const { cache, cipher } = setup();
    await cache.keysFor('example.com');

    cache.clear();
    await cache.keysFor('example.com');

    expect(cipher.decrypt).toHaveBeenCalledTimes(2);
  });

  it('stays bounded', async () => {
    const { cache, source } = setup();
    for (let i = 0; i < 40; i += 1) await cache.keysFor(`d${String(i)}.test`);

    await cache.keysFor('d0.test');

    expect(source.findDomain).toHaveBeenCalledTimes(41);
  });
});
