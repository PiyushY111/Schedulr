import { z } from 'zod';

import { eventTypeCreateSchema } from '@scheduler/shared';
import type { EventTypeUpdate, EventTypeView } from '@scheduler/shared';

import { ApiError } from '../../../lib/api-client.ts';

export const EDITOR_TABS = ['details', 'scheduling', 'limits', 'invitee', 'notifications'] as const;
export type EditorTab = (typeof EDITOR_TABS)[number];

export const TAB_LABELS: Record<EditorTab, string> = {
  details: 'Details',
  scheduling: 'Scheduling',
  limits: 'Limits',
  invitee: 'Invitee options',
  notifications: 'Notifications',
};

/** Top-level form keys shown on each tab, in on-screen order. */
export const TAB_FIELDS: Record<EditorTab, readonly string[]> = {
  details: [
    'title',
    'slug',
    'description',
    'durations',
    'defaultDuration',
    'locations',
    'color',
    'visibility',
  ],
  scheduling: [
    'scheduleId',
    'window',
    'minNoticeMin',
    'slotStepMin',
    'bufferBeforeMin',
    'bufferAfterMin',
  ],
  limits: ['dailyLimit', 'weeklyLimit', 'reschedulePolicy'],
  invitee: ['seats', 'approval', 'guests', 'redirectUrl', 'timeZone'],
  notifications: ['reminders', 'followUp'],
};

export const tabOf = (path: string): EditorTab =>
  EDITOR_TABS.find((tab) => TAB_FIELDS[tab].includes(path.split('.')[0] ?? '')) ?? 'details';

/** The id of the control that shows `path` (used to focus it). */
export const fieldId = (path: string) => `field-${path.replaceAll('.', '-')}`;

/** Details form = the event type fields the create schema checks. */
export const detailsSchema = eventTypeCreateSchema;
export type DetailsInput = z.input<typeof detailsSchema>;
export type DetailsOutput = z.output<typeof detailsSchema>;

export const detailsOf = (eventType: EventTypeView): DetailsInput => ({
  title: eventType.title,
  slug: eventType.slug,
  description: eventType.description ?? '',
  durations: eventType.durations,
  defaultDuration: eventType.defaultDuration,
  visibility: eventType.visibility,
  color: eventType.color,
  locations: eventType.locations,
});

/** Only the changed fields; an emptied description is cleared (null). */
export function detailsPatch(
  values: DetailsOutput,
  dirty: Partial<Record<keyof DetailsInput, unknown>>,
): EventTypeUpdate {
  const keys = (Object.keys(values) as (keyof DetailsOutput)[]).filter((key) =>
    Boolean(dirty[key]),
  );
  return Object.fromEntries(
    keys.map((key) => [
      key,
      key === 'description' && values.description === '' ? null : values[key],
    ]),
  );
}

/** Sorts error paths by tab, then by field order within the tab. */
export function firstInScreenOrder(paths: readonly string[]): string | undefined {
  const rank = (path: string) => {
    const tab = tabOf(path);
    return EDITOR_TABS.indexOf(tab) * 100 + TAB_FIELDS[tab].indexOf(path.split('.')[0] ?? '');
  };
  return [...paths].sort((a, b) => rank(a) - rank(b))[0];
}

const issuesSchema = z.object({
  body: z.object({
    issues: z.array(
      z.object({ path: z.array(z.union([z.string(), z.number()])), message: z.string() }),
    ),
  }),
});

/** `details.body.issues` of a 400 VALIDATION_FAILED, as dotted paths. */
export function serverIssues(error: unknown): { path: string; message: string }[] {
  if (!(error instanceof ApiError) || error.code !== 'VALIDATION_FAILED') return [];
  const parsed = issuesSchema.safeParse(error.details);
  if (!parsed.success) return [];
  return parsed.data.body.issues.map(({ path, message }) => ({ path: path.join('.'), message }));
}
