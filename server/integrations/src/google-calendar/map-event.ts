import { fromIsoUtc, isValidZone, parseLocalDate, startOfLocalDay } from '@scheduler/scheduling';
import type { EpochMs, IanaZone } from '@scheduler/scheduling';

import type { ExternalBusyEvent, SelfResponse } from '../types';

import type { GoogleEvent } from './schemas';

const SELF_RESPONSES = new Set<string>(['accepted', 'declined', 'tentative', 'needsAction']);
/** Never busy: a working location only says where you work. */
const NOT_BUSY_TYPES = new Set(['workingLocation']);

type EventTime = NonNullable<GoogleEvent['start']>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Phase 9 M7: our block id, only on events tagged `schedulerBlock=true` (decision D3). */
function blockIdOf(event: GoogleEvent): string | null {
  const props = event.extendedProperties?.private;
  if (props?.schedulerBlock !== 'true') return null;
  const id = props.schedulerBlockId;
  // The column is a uuid: anything else (an edited property) is plain busy time.
  return id !== undefined && UUID.test(id) ? id.toLowerCase() : null;
}

function instant(
  time: EventTime | undefined,
  zone: IanaZone,
): { at: EpochMs; allDay: boolean } | null {
  try {
    if (time?.dateTime !== undefined) return { at: fromIsoUtc(time.dateTime), allDay: false };
    if (time?.date !== undefined)
      return { at: startOfLocalDay(parseLocalDate(time.date), zone), allDay: true };
  } catch {
    // Unparseable times are bad data: the event is dropped below.
  }
  return null;
}

/**
 * A Google event as busy time, or `null` when it can never block time (cancelled, working
 * location, unusable times). All-day dates are local midnights in the event's own zone, or else
 * `calendarZone`; the end date is exclusive, so DST days give 23/25 h blocks.
 */
export function mapEvent(event: GoogleEvent, calendarZone: IanaZone): ExternalBusyEvent | null {
  if (event.status === 'cancelled') return null;
  if (event.eventType !== undefined && NOT_BUSY_TYPES.has(event.eventType)) return null;

  const eventZone = event.start?.timeZone;
  const zone = eventZone !== undefined && isValidZone(eventZone) ? eventZone : calendarZone;
  const start = instant(event.start, zone);
  const end = instant(event.end, zone);
  if (start === null || end === null || end.at <= start.at) return null;

  const self = event.attendees?.find((attendee) => attendee.self === true)?.responseStatus;
  return {
    externalEventId: event.id,
    start: start.at,
    end: end.at,
    transparency: event.transparency === 'transparent' ? 'transparent' : 'opaque',
    isAllDay: start.allDay,
    selfResponse: self !== undefined && SELF_RESPONSES.has(self) ? (self as SelfResponse) : null,
    bookingId: event.extendedProperties?.private?.schedulerBookingId ?? null,
    blockId: blockIdOf(event),
  };
}
