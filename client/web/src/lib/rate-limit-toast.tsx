import { toast } from '@scheduler/ui';

import { RateLimitedMessage } from '../components/rate-limited-message.tsx';

import { now } from './clock.ts';

const TOAST_ID = 'rate-limited';
const FALLBACK_SECONDS = 10;
const MS_PER_SECOND = 1000;

/** One toast (replaced, not stacked) counting down the API's Retry-After (Phase 8 M1). */
export function notifyRateLimited(retryAfterSec: number | undefined): void {
  const seconds = retryAfterSec ?? FALLBACK_SECONDS;
  toast.error(<RateLimitedMessage until={now() + seconds * MS_PER_SECOND} />, {
    id: TOAST_ID,
    duration: (seconds + 1) * MS_PER_SECOND,
  });
}
