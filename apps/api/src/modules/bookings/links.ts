import type { EncryptedLinks } from '@scheduler/jobs';
import { DAY_MS } from '@scheduler/scheduling';
import type { EpochMs } from '@scheduler/scheduling';
import type { TokenCipher } from '@scheduler/shared/crypto';

import { generateToken, hashToken } from '../../lib/tokens';

/** Manage and .ics links stay valid until 30 days after the meeting (decision D3). */
export const TOKEN_GRACE_MS = 30 * DAY_MS;

/** Tokens for a booking: raw values go to the invitee once, hashes to the database. */
export function newTokens(end: EpochMs) {
  const manage = generateToken();
  const ics = generateToken();
  return {
    raw: { manage, ics },
    rows: [
      { purpose: 'MANAGE' as const, tokenHash: hashToken(manage), expiresAt: end + TOKEN_GRACE_MS },
      { purpose: 'ICS' as const, tokenHash: hashToken(ics), expiresAt: end + TOKEN_GRACE_MS },
    ],
  };
}

/** AAD binds each ciphertext to its booking and purpose. */
export const linkAad = (bookingId: string, purpose: 'manage' | 'ics') =>
  `booking:${bookingId}:${purpose}`;

export const encryptLinks = (
  cipher: Pick<TokenCipher, 'encrypt'>,
  bookingId: string,
  raw: { manage: string; ics: string },
): EncryptedLinks => ({
  manage: cipher.encrypt(raw.manage, linkAad(bookingId, 'manage')),
  ics: cipher.encrypt(raw.ics, linkAad(bookingId, 'ics')),
});
