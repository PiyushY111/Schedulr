import { z } from 'zod';

import { httpUrl, isHttps, optional } from './parsers';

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
}

export function refineCalendar(env: CalendarEnvInput, ctx: z.RefinementCtx): void {
  if (env.NODE_ENV !== 'production') return;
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
