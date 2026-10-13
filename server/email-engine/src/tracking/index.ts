export { approximateReason, PREFETCH_WINDOW_MS } from './approximate';
export type { ApproximateReason } from './approximate';
export { rewriteForTracking } from './rewrite';
export type { RewriteOptions, RewriteResult, TrackedLink } from './rewrite';
export { signTrackingToken, TRACKING_TOKEN_TTL_MS, verifyTrackingToken } from './sign';
export type { TrackingClaims, TrackingKeys, TrackingKind } from './sign';
export { createEmailTracker, TRACKABLE_CATEGORIES } from './tracker';
export type {
  EmailTracker,
  EmailTrackerDeps,
  TrackableCategory,
  TrackInput,
  TrackingPolicy,
} from './tracker';
