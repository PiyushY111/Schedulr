import { HOUR_MS } from '@scheduler/scheduling';
import type { EpochMs } from '@scheduler/scheduling';
import type { TokenCipher } from '@scheduler/shared/crypto';

import { generateToken, hashToken } from '../../../lib/tokens';
import type { NewTokenRow } from '../token-rows';

/** AAD binds each encrypted approve/decline token to its booking and action. */
export const approvalAad = (bookingId: string, action: 'approve' | 'decline') =>
  `booking:${bookingId}:${action}`;

/**
 * Phase 12 M2: the owner's one-click approve and decline tokens. Only their sha256 is stored; they
 * stop working when the request expires (or is decided: both are spent together).
 */
export function newApprovalTokens(expiresAt: EpochMs) {
  const approve = generateToken();
  const decline = generateToken();
  const rows: NewTokenRow[] = [
    { purpose: 'APPROVE', tokenHash: hashToken(approve), expiresAt },
    { purpose: 'DECLINE', tokenHash: hashToken(decline), expiresAt },
  ];
  return { raw: { approve, decline }, rows };
}

export const encryptApprovalTokens = (
  cipher: Pick<TokenCipher, 'encrypt'>,
  bookingId: string,
  raw: { approve: string; decline: string },
) => ({
  approve: cipher.encrypt(raw.approve, approvalAad(bookingId, 'approve')),
  decline: cipher.encrypt(raw.decline, approvalAad(bookingId, 'decline')),
});

/** When a new request expires; null when the event confirms bookings at once. */
export const approvalExpiryOf = (
  settings: { requiresApproval: boolean; approvalExpiryHours: number },
  now: EpochMs,
): EpochMs | null =>
  settings.requiresApproval ? now + settings.approvalExpiryHours * HOUR_MS : null;
