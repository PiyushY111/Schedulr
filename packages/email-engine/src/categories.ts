import type { EmailCategory, SuppressionReason, SuppressionScope } from './types';

/**
 * BullMQ priority (lower runs first): password resets never wait behind reminders, and the
 * owner's digests (Phase 10 M5) wait behind everything else.
 */
export const CATEGORY_PRIORITY: Readonly<Record<EmailCategory, number>> = {
  ACCOUNT: 1,
  TRANSACTIONAL: 2,
  REMINDER: 3,
  DIGEST: 4,
  /** Phase 10 M6: the owner is waiting for their "Send test". */
  TEST: 2,
  /** Phase 10 M7: deliverability is degrading; the owner hears first. */
  ALERT: 1,
};

/**
 * Whether a suppression stops mail of `category`:
 * - REMINDER scope (List-Unsubscribe on a reminder) stops reminders only;
 * - ALL stops everything, except that an unsubscribe never blocks ACCOUNT mail (password resets)
 *   or ALERT mail (delivery problems, Phase 10 M7).
 */
export function suppressionBlocks(
  { scope, reason }: { scope: SuppressionScope; reason: SuppressionReason },
  category: EmailCategory,
): boolean {
  if (scope === 'REMINDER') return category === 'REMINDER';
  // Account mail and delivery alerts (Phase 10 M7) are not optional mail.
  if (category === 'ACCOUNT' || category === 'ALERT') return reason !== 'UNSUBSCRIBE';
  return true;
}
