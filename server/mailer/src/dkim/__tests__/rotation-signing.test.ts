import { dkimVerify } from 'mailauth';
import { beforeAll, describe, expect, it } from 'vitest';

import { buildMime, dkimKeyAad } from '@scheduler/email-engine';
import type { MimeSource } from '@scheduler/email-engine';
import { createTokenCipher, parseKeyring } from '@scheduler/shared/crypto';

import { createDkimKeyCache } from '../key-cache';
import type { DomainKeyRecord } from '../key-cache';
import { signMessage } from '../sign';

import { rsaKeyPair, stubDkimResolver } from './test-keys';
import type { TestKeyPair } from './test-keys';

/**
 * Phase 10 M9: signing across a DKIM key switch. Activation copies the new key into the domain's
 * signing columns and clears the cache; every message carries exactly one RSA signature, and with
 * both records still published (the old key RETIRING for 7 days) mail signed just before, during
 * and after the switch all verifies.
 */
const DOMAIN = 'example.com';
const DOMAIN_ID = '7c1f0a52-1d5e-4b6e-9a1d-2f6c1d5e8a90';
const NOW = Date.UTC(2026, 9, 14, 9);
const cipher = createTokenCipher(parseKeyring('1:ZGV2LW9ubHktdG9rZW4ta2V5LW5ldmVyLWluLXByb2Q=', 1));

let oldKey: TestKeyPair;
let newKey: TestKeyPair;

beforeAll(() => {
  oldKey = rsaKeyPair();
  newKey = rsaKeyPair();
});

const row = (selector: string, key: TestKeyPair): DomainKeyRecord => ({
  id: DOMAIN_ID,
  domain: DOMAIN,
  dkimSelector: selector,
  encryptedDkimKey: cipher.encrypt(key.privateKey, dkimKeyAad(DOMAIN_ID, selector)),
  ed25519Selector: null,
  encryptedEd25519Key: null,
});

const source = (n: number): MimeSource => ({
  id: `0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a9${String(n)}`,
  messageIdHdr: `<m${String(n)}@${DOMAIN}>`,
  toEmail: 'sam@example.org',
  toName: null,
  fromEmail: `notifications@${DOMAIN}`,
  fromName: null,
  replyTo: null,
  subject: `Message ${String(n)}`,
  category: 'TRANSACTIONAL',
  templateKey: 'booking.confirmed.invitee',
  htmlBody: '<p>Hi</p>',
  textBody: 'Hi',
  icsMethod: null,
  icsBody: null,
  unsubscribeToken: null,
});

const selectorsOf = (raw: Buffer) =>
  [...raw.toString().matchAll(/^DKIM-Signature:[^]*?\bs=([^;\s]+)/gm)].map((m) => m[1]);

describe('DKIM signing across a rotation', () => {
  it('signs with exactly one key at a time, and everything verifies while both are published', async () => {
    // The domain row as the mailer reads it: the old key until activation copies the new one in.
    let stored = row('s2026a', oldKey);
    const cache = createDkimKeyCache({
      source: { findDomain: () => Promise.resolve(stored) },
      cipher,
      now: () => NOW,
      ed25519Enabled: false,
    });
    const resolver = stubDkimResolver({
      [`s2026a._domainkey.${DOMAIN}`]: { key: oldKey, type: 'rsa' },
      [`s202610._domainkey.${DOMAIN}`]: { key: newKey, type: 'rsa' },
    });
    const at = new Date(NOW);
    const send = async (n: number) => {
      const raw = await buildMime(source(n), {
        date: NOW,
        defaultFromName: 'Scheduler',
        apiUrl: 'https://api.example.com',
      });
      return signMessage(raw, await cache.keysFor(DOMAIN), at);
    };

    const before = await send(1);
    // Activation: the new key becomes the signing key… but this mailer still has the old one cached.
    stored = row('s202610', newKey);
    const during = await send(2);
    // …until the activation step clears the cache.
    cache.clear();
    const after = await send(3);

    expect([before, during, after].map(selectorsOf)).toEqual([['s2026a'], ['s2026a'], ['s202610']]);
    for (const signed of [before, during, after]) {
      const { results } = await dkimVerify(signed, { resolver, curTime: at });
      expect(results.map((result) => result.status.result)).toEqual(['pass']);
    }
  });
});
