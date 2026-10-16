import { useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import * as React from 'react';

import { Input, Label } from '@scheduler/ui';

import { eventTypesQueryOptions } from '../../event-types/api/event-types.ts';
import type { BookingsParamKey } from '../use-bookings-params.ts';

const SEARCH_DEBOUNCE_MS = 300;

const selectClass =
  'native-select flex h-10 w-full rounded-lg border border-input bg-card pl-3 pr-10 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

interface BookingsFiltersProps {
  values: { q: string; eventTypeId: string; from: string; to: string };
  onChange: (
    patch: Partial<Record<BookingsParamKey, string | undefined>>,
    replace?: boolean,
  ) => void;
}

/** Search (debounced), event type and date range; all kept in the URL. */
export function BookingsFilters({ values, onChange }: BookingsFiltersProps) {
  const eventTypes = useQuery(eventTypesQueryOptions);
  const [search, setSearch] = React.useState(values.q);

  React.useEffect(() => {
    if (search === values.q) return;
    const timer = window.setTimeout(() => {
      onChange({ q: search }, true);
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [search, values.q, onChange]);

  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto_auto]">
      <div className="space-y-1.5">
        <Label htmlFor="bookings-search">Search</Label>
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            id="bookings-search"
            type="search"
            className="pl-8"
            placeholder="Invitee name, email or booking ID"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
            }}
          />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="bookings-event-type">Event type</Label>
        <select
          id="bookings-event-type"
          className={selectClass}
          value={values.eventTypeId}
          onChange={(event) => {
            onChange({ eventTypeId: event.target.value });
          }}
        >
          <option value="">All event types</option>
          {(eventTypes.data ?? []).map((eventType) => (
            <option key={eventType.id} value={eventType.id}>
              {eventType.title}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="bookings-from">From</Label>
        <Input
          id="bookings-from"
          type="date"
          value={values.from}
          onChange={(event) => {
            onChange({ from: event.target.value });
          }}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="bookings-to">To</Label>
        <Input
          id="bookings-to"
          type="date"
          value={values.to}
          onChange={(event) => {
            onChange({ to: event.target.value });
          }}
        />
      </div>
    </div>
  );
}
