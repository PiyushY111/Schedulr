import { z } from 'zod';

/** PATCH /integrations/calendars/:id: which busy time a calendar contributes (decision D3). */
export const calendarPatchSchema = z
  .strictObject({
    checkConflicts: z.boolean().optional(),
    ignoreFree: z.boolean().optional(),
    ignoreAllDay: z.boolean().optional(),
    ignoreDeclined: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, 'Change at least one setting');

/** PUT /integrations/destination: where new bookings are written. */
export const destinationSchema = z.strictObject({ calendarId: z.uuid('Choose a calendar') });

/** PATCH /integrations/settings */
export const calendarSettingsSchema = z.strictObject({ googleSendsInvites: z.boolean() });

export type CalendarPatch = z.infer<typeof calendarPatchSchema>;
export type CalendarSettingsUpdate = z.infer<typeof calendarSettingsSchema>;

export const CALLBACK_ERRORS = [
  'access_denied',
  'invalid_state',
  'session_mismatch',
  'missing_scopes',
  'exchange_failed',
  'account_in_use',
  /** Google sent another `error=` (server_error, temporarily_unavailable, …). */
  'provider_error',
  /** Google Calendar isn't configured on this server. */
  'not_configured',
] as const;
export type CalendarCallbackError = (typeof CALLBACK_ERRORS)[number];

export interface CalendarView {
  id: string;
  name: string;
  color: string | null;
  timeZone: string;
  isPrimary: boolean;
  accessRole: 'freeBusyReader' | 'reader' | 'writer' | 'owner';
  /** Can receive bookings (writer/owner). */
  writable: boolean;
  checkConflicts: boolean;
  isDestination: boolean;
  ignoreFree: boolean;
  ignoreAllDay: boolean;
  ignoreDeclined: boolean;
  /** ISO instant, or null before the first import finished. */
  lastSyncedAt: string | null;
  syncError: string | null;
}

export interface CalendarConnectionView {
  id: string;
  provider: 'GOOGLE';
  email: string;
  status: 'ACTIVE' | 'NEEDS_RECONNECT';
  lastError: string | null;
  calendars: CalendarView[];
}

/** GET /integrations */
export interface IntegrationsView {
  /** Calendar connections are possible (Google credentials, or the dev fake). */
  available: boolean;
  connections: CalendarConnectionView[];
  destinationCalendarId: string | null;
  settings: { googleSendsInvites: boolean };
  /** An ACTIVE connection holds the destination: Google Meet locations can be used. */
  meetReady: boolean;
}
