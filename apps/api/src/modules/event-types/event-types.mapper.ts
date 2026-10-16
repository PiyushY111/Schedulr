import { fromSettingsRow } from '@scheduler/shared';
import type { EventTypeView } from '@scheduler/shared';

import type { EventTypeRecord, EventTypeWithSettingsRecord } from './event-types.repository';

export interface EventTypeViews {
  eventType: (record: EventTypeRecord) => EventTypeView;
  withSettings: (record: EventTypeWithSettingsRecord) => EventTypeView;
}

/** Row → API shape; `webUrl` builds the public booking link. */
export function createEventTypeViews(webUrl: string): EventTypeViews {
  const eventType = ({
    ownerUsername,
    createdAt,
    updatedAt,
    ...record
  }: EventTypeRecord): EventTypeView => ({
    id: record.id,
    slug: record.slug,
    title: record.title,
    description: record.description,
    durations: record.durations,
    defaultDuration: record.defaultDuration,
    kind: record.kind,
    visibility: record.visibility,
    color: record.color,
    locations: record.locations,
    position: record.position,
    active: record.active,
    bookingUrl: `${webUrl.replace(/\/$/, '')}/${ownerUsername}/${record.slug}`,
    createdAt: createdAt.toISOString(),
    updatedAt: updatedAt.toISOString(),
  });

  return {
    eventType,
    withSettings: ({ settings, ...record }) => ({
      ...eventType(record),
      settings: fromSettingsRow(settings),
    }),
  };
}
