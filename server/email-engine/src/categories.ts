import type { EmailCategory, SuppressionReason, SuppressionScope } from './types';

/** BullMQ priority (lower runs first): password resets never wait behind reminders. */
export const CATEGORY_PRIORITY: Readonly<Record<EmailCategory, number>> = {
  ACCOUNT: 1,
  TRANSACTIONAL: 2,
  REMINDER: 3,
};

/**
 * Whether a suppression stops mail of `category`:
 * - REMINDER scope (List-Unsubscribe on a reminder) stops reminders only;
 * - ALL stops everything, except that an unsubscribe never blocks ACCOUNT mail (password resets).
 */
export function suppressionBlocks(
  { scope, reason }: { scope: SuppressionScope; reason: SuppressionReason },
  category: EmailCategory,
): boolean {
  if (scope === 'REMINDER') return category === 'REMINDER';
  if (category === 'ACCOUNT') return reason !== 'UNSUBSCRIBE';
  return true;
}
