import { suppressionBlocks } from './categories';
import type { EmailStore, NewSuppression } from './ports';
import type { EmailCategory, SuppressionReason, SuppressionScope } from './types';

/**
 * Whether a new suppression replaces the existing row for the same (email, scope): only a
 * delivery problem (bounce, complaint, manual) over an unsubscribe — it is stronger, because it
 * also blocks ACCOUNT mail.
 */
export const replacesSuppression = (
  existing: SuppressionReason | undefined,
  incoming: SuppressionReason,
): boolean => existing === undefined || (existing === 'UNSUBSCRIBE' && incoming !== 'UNSUBSCRIBE');

/** True when any suppression of `email` blocks mail of `category`. */
export async function isSuppressed(
  store: EmailStore,
  email: string,
  category: EmailCategory,
): Promise<boolean> {
  const suppressions = await store.findSuppressions(email);
  return suppressions.some((suppression) => suppressionBlocks(suppression, category));
}

/** Records a suppression unless a row at least as strong exists (see replacesSuppression). */
export async function suppress(store: EmailStore, suppression: NewSuppression): Promise<void> {
  const existing = (await store.findSuppressions(suppression.email)).find(
    (row) => row.scope === suppression.scope,
  );
  if (!replacesSuppression(existing?.reason, suppression.reason)) return;
  await store.saveSuppression(suppression);
}

/** Removes one suppression (owner action). True when there was one. */
export const unsuppress = (
  store: EmailStore,
  email: string,
  scope: SuppressionScope,
): Promise<boolean> => store.deleteSuppression(email, scope);
