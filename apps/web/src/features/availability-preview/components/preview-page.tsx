import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, CalendarClock } from 'lucide-react';
import * as React from 'react';
import { Link } from 'react-router-dom';

import { Button, Card, CardContent, Skeleton } from '@scheduler/ui';

import { FormAlert } from '../../../components/form-field.tsx';
import { EmptyState, PageHeader } from '../../../components/page-header.tsx';
import { usePreferredZone } from '../../../components/time-zone-picker/index.ts';
import { ApiError } from '../../../lib/api-client.ts';
import { now } from '../../../lib/clock.ts';
import { formErrorMessage } from '../../../lib/form-errors.ts';
import {
  addDays,
  formatDayHeading,
  localDateOf,
  parseZone,
  startOfLocalWeek,
} from '../../../lib/time.ts';
import { meQueryOptions } from '../../auth/api.ts';
import { eventTypesQueryOptions } from '../../event-types/api/event-types.ts';
import { useAvailabilityPreview } from '../api/use-availability-preview.ts';

import { PreviewControls } from './preview-controls.tsx';
import { SlotsWeekGrid } from './slots-week-grid.tsx';

const DAYS_PER_WEEK = 7;

/** The message plus the request id, so a report can be traced in the API logs. */
function errorText(error: unknown): string {
  const message = formErrorMessage(error);
  return error instanceof ApiError && error.requestId
    ? `${message} (request ID ${error.requestId})`
    : message;
}

const back = (
  <Link
    to="/app/availability"
    className="inline-flex items-center gap-1 rounded-sm hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
  >
    <ArrowLeft className="h-4 w-4" aria-hidden="true" />
    Availability
  </Link>
);
const heading = (
  <PageHeader
    kicker={back}
    title="Preview slots"
    description="Exactly the times invitees see, for any event type and time zone."
  />
);

/** `/app/availability/preview`: exactly the slots invitees get, in any zone, week by week. */
export function AvailabilityPreviewPage() {
  const { data: me } = useQuery(meQueryOptions);
  const eventTypes = useQuery(eventTypesQueryOptions);
  const [zoneName, setZone] = usePreferredZone();
  const [chosenEvent, setChosenEvent] = React.useState<string>();
  const [chosenDuration, setChosenDuration] = React.useState<number>();
  const [weekOffset, setWeekOffset] = React.useState(0);

  const zone = parseZone(zoneName);
  const eventType =
    eventTypes.data?.find((item) => item.id === chosenEvent) ?? eventTypes.data?.[0];
  const duration =
    chosenDuration !== undefined && eventType?.durations.includes(chosenDuration)
      ? chosenDuration
      : eventType?.defaultDuration;
  const from = addDays(
    startOfLocalWeek(localDateOf(now(), zone), me?.weekStart === 'SUNDAY' ? 7 : 1),
    weekOffset * DAYS_PER_WEEK,
  );
  const dates = Array.from({ length: DAYS_PER_WEEK }, (_, index) => addDays(from, index));
  const to = addDays(from, DAYS_PER_WEEK - 1);
  const preview = useAvailabilityPreview(
    eventType && duration !== undefined
      ? { eventTypeId: eventType.id, from, to, tz: zone, duration }
      : undefined,
  );
  const locale = me?.locale ?? 'en';

  if (eventTypes.isError) {
    return (
      <div>
        {heading}
        <FormAlert message={errorText(eventTypes.error)} />
      </div>
    );
  }
  if (eventTypes.data === undefined || !me) {
    return (
      <div aria-busy="true">
        {heading}
        <div role="status" aria-label="Loading preview">
          <Skeleton className="h-96 w-full rounded-xl" />
        </div>
      </div>
    );
  }
  if (!eventType || duration === undefined) {
    return (
      <div>
        {heading}
        <EmptyState
          icon={<CalendarClock />}
          title="No event types yet"
          action={
            <Button asChild>
              <Link to="/app/event-types">Create an event type</Link>
            </Button>
          }
        >
          Previews show the times people can book for one of your event types.
        </EmptyState>
      </div>
    );
  }

  const empty = preview.data?.days.length === 0;
  return (
    <div>
      {heading}
      <div className="space-y-6">
        <PreviewControls
          eventTypes={eventTypes.data}
          eventType={eventType}
          duration={duration}
          zone={zone}
          weekLabel={`${formatDayHeading(from, locale)} – ${formatDayHeading(to, locale)}`}
          onEventType={setChosenEvent}
          onDuration={setChosenDuration}
          onZone={setZone}
          onWeek={(step) => {
            setWeekOffset((current) => (step === 0 ? 0 : current + step));
          }}
        />
        <FormAlert message={preview.isError ? errorText(preview.error) : undefined} />
        {empty && (
          <p className="rounded-lg bg-muted px-4 py-3 text-sm font-medium">
            No availability this week. Try the next week, or check your hours.
          </p>
        )}
        <Card>
          <CardContent className="pt-6">
            <SlotsWeekGrid
              dates={dates}
              days={preview.data?.days}
              zone={zone}
              hour12={me.timeFormat === 'H12'}
              locale={locale}
              loading={preview.isPending && !preview.isError}
            />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
