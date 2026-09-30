import type { z } from 'zod';

import { isValidZone, parseZone } from '@scheduler/scheduling';

import type { ExternalCalendar } from '../types';

import type { calendarListEntrySchema } from './schemas';

/** A calendar-list entry; the owner's own name for it wins, a missing or unknown zone is UTC. */
export const mapCalendar = (entry: z.infer<typeof calendarListEntrySchema>): ExternalCalendar => ({
  externalId: entry.id,
  name: entry.summaryOverride ?? entry.summary ?? entry.id,
  color: entry.backgroundColor ?? null,
  timeZone:
    entry.timeZone !== undefined && isValidZone(entry.timeZone) ? entry.timeZone : parseZone('UTC'),
  isPrimary: entry.primary ?? false,
  accessRole: entry.accessRole,
});
