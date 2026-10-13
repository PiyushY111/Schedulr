import { TRACKABLE_EMAIL_CATEGORIES } from '@scheduler/shared';
import type { TrackableEmailCategory } from '@scheduler/shared';

import type { Clock } from '../ports';
import type { EmailCategory } from '../types';

import { rewriteForTracking } from './rewrite';
import type { RewriteResult } from './rewrite';
import { signTrackingToken } from './sign';
import type { TrackingKeys } from './sign';

/**
 * Categories the owner may track (D6). Account mail (verify/reset), alerts and test sends never
 * are: the first carry secrets, the others are mail to the owner about the system itself.
 */
export const TRACKABLE_CATEGORIES = TRACKABLE_EMAIL_CATEGORIES;
export type TrackableCategory = TrackableEmailCategory;

const isTrackable = (category: EmailCategory): category is TrackableCategory =>
  (TRACKABLE_CATEGORIES as readonly EmailCategory[]).includes(category);

/** Whether the sending owner turned tracking on for this category (Prisma side in the worker). */
export interface TrackingPolicy {
  isEnabled(input: {
    category: TrackableCategory;
    bookingId?: string | undefined;
    to: string;
  }): Promise<boolean>;
}

export interface TrackInput {
  messageId: string;
  category: EmailCategory;
  bookingId?: string | undefined;
  to: string;
  html: string;
}

export interface EmailTracker {
  /** The tracked HTML and its links; null when this message is not tracked. */
  apply(input: TrackInput): Promise<RewriteResult | null>;
}

export interface EmailTrackerDeps {
  policy: TrackingPolicy;
  keys: TrackingKeys;
  /** API_PUBLIC_URL: serves `/api/v1/email/t/…`. */
  apiUrl: string;
  /** WEB_PUBLIC_URL: its links (manage, feedback, verify…) are never rewritten. */
  webUrl: string;
  clock: Clock;
}

const TRACKING_PATH = '/api/v1/email/t';

/**
 * Phase 10 M8: decided once, at enqueue (`EmailMessage.trackingEnabled`), so changing the setting
 * later never alters mail already queued. The rewritten HTML is what gets stored and DKIM-signed.
 */
export function createEmailTracker(deps: EmailTrackerDeps): EmailTracker {
  const base = `${deps.apiUrl.replace(/\/+$/, '')}${TRACKING_PATH}`;

  return {
    async apply({ messageId, category, bookingId, to, html }) {
      if (!isTrackable(category)) return null;
      if (!(await deps.policy.isEnabled({ category, bookingId, to }))) return null;
      const now = deps.clock.now();
      const token = (kind: 'open' | 'click', index: number) =>
        signTrackingToken({ kind, messageId, index }, deps.keys, now);
      return rewriteForTracking(html, {
        skipOrigins: [deps.webUrl, deps.apiUrl],
        clickUrl: (index) => `${base}/c/${token('click', index)}`,
        pixelUrl: `${base}/o/${token('open', 0)}.gif`,
      });
    },
  };
}
