import type { Me } from '@scheduler/shared';

import { fromIsoUtc } from '../../lib/time.ts';

const DAY_MS = 86_400_000;
/** F01 D1: prompt once the account is a week old … */
const SHOW_AFTER_MS = 7 * DAY_MS;
/** … and come back a month after it was dismissed. */
const SNOOZE_MS = 30 * DAY_MS;

/** Whether the dashboard should prompt for 2FA at `at` (epoch ms). */
export function shouldNudge(me: Me, at: number, lastDismissed: number): boolean {
  if (me.twoFactorEnabled) return false;
  if (at - fromIsoUtc(me.createdAt) < SHOW_AFTER_MS) return false;
  return at - lastDismissed >= SNOOZE_MS;
}
