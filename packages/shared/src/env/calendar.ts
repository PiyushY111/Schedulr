import { z } from 'zod';

import { booleanString, httpUrl, isHttps, optional } from './parsers';

export const CALENDAR_PROVIDERS = ['google', 'fake'] as const;

/** Busy-time import and freshness (Phase 5 M4), shared by the API and the worker. */
export const busyShape = {
  BUSY_IMPORT_DAYS: z.coerce.number().int().min(1).max(365).default(90),
  BUSY_REFRESH_INTERVAL_MIN: z.coerce.number().int().min(1).max(1440).default(10),
  BUSY_STALE_AFTER_MIN: z.coerce.number().int().min(1).max(1440).default(20),
  BUSY_IMPORT_MAX_EVENTS: z.coerce.number().int().min(100).max(100_000).default(10_000),
};

/** Google Calendar connections (Phase 5). `fake` is an in-Redis stand-in for dev and E2E. */
export const calendarShape = {
  CALENDAR_PROVIDER: z.enum(CALENDAR_PROVIDERS).default('google'),
  ...busyShape,
  /** ORGANIZER of booking .ics files (Phase 6): a no-reply sender, not the owner's own email. */
  BOOKING_ORGANIZER_EMAIL: z.email().default('no-reply@scheduler.localhost'),
  /**
   * Phase 9: Google push notifications (events.watch). Stands in for the deferred Phase 8
   * `google-push-sync` feature flag. Off: calendars keep the 10-minute polling.
   */
  GOOGLE_PUSH_SYNC_ENABLED: booleanString.default(false),
  /**
   * Public https origin Google posts notifications to (`…/api/v1/webhooks-in/google/calendar`).
   * Dev: a tunnel such as `cloudflared tunnel --url http://localhost:3100`.
   */
  GOOGLE_WEBHOOK_BASE_URL: optional(httpUrl),
};

/** The API also needs the Calendar OAuth callback (not the sign-in one: different scopes). */
export const apiCalendarShape = {
  ...calendarShape,
  GOOGLE_OAUTH_REDIRECT_URI: optional(httpUrl),
};

interface CalendarEnvInput {
  NODE_ENV: string;
  CALENDAR_PROVIDER: (typeof CALENDAR_PROVIDERS)[number];
  GOOGLE_OAUTH_REDIRECT_URI?: string | undefined;
  GOOGLE_PUSH_SYNC_ENABLED: boolean;
  GOOGLE_WEBHOOK_BASE_URL?: string | undefined;
}

export function refineCalendar(env: CalendarEnvInput, ctx: z.RefinementCtx): void {
  if (env.GOOGLE_PUSH_SYNC_ENABLED && env.GOOGLE_WEBHOOK_BASE_URL === undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['GOOGLE_WEBHOOK_BASE_URL'],
      message: 'Required when GOOGLE_PUSH_SYNC_ENABLED is true',
    });
  }
  if (env.NODE_ENV !== 'production') return;
  if (env.GOOGLE_WEBHOOK_BASE_URL !== undefined && !isHttps(env.GOOGLE_WEBHOOK_BASE_URL)) {
    ctx.addIssue({
      code: 'custom',
      path: ['GOOGLE_WEBHOOK_BASE_URL'],
      message: 'Must use https in production (Google only posts to https)',
    });
  }
  if (env.CALENDAR_PROVIDER === 'fake') {
    ctx.addIssue({
      code: 'custom',
      path: ['CALENDAR_PROVIDER'],
      message: 'The fake calendar is not allowed in production',
    });
  }
  if (env.GOOGLE_OAUTH_REDIRECT_URI !== undefined && !isHttps(env.GOOGLE_OAUTH_REDIRECT_URI)) {
    ctx.addIssue({
      code: 'custom',
      path: ['GOOGLE_OAUTH_REDIRECT_URI'],
      message: 'Must use https in production',
    });
  }
}
