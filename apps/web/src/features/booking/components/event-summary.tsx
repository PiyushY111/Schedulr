import { Clock, Hourglass, MapPin, Users } from 'lucide-react';

import type { PublicEventPage } from '@scheduler/shared';
import { Avatar } from '@scheduler/ui';

import { locationLabels } from '../lib/format.ts';

interface EventSummaryProps {
  page: PublicEventPage;
  duration: number;
}

export function EventSummary({ page, duration }: EventSummaryProps) {
  const { host, event } = page;
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <Avatar src={host.avatarUrl} name={host.name} decorative className="h-10 w-10" />
        <p className="text-sm font-semibold text-muted-foreground">{host.name}</p>
      </div>
      <h1 className="text-[1.75rem] font-bold leading-tight tracking-tight">{event.title}</h1>
      <ul className="space-y-2 text-sm text-muted-foreground">
        <li className="flex items-center gap-2">
          <Clock className="h-4 w-4" aria-hidden="true" />
          {duration} min
        </li>
        {event.seats !== null && (
          <li className="flex items-center gap-2">
            <Users className="h-4 w-4" aria-hidden="true" />
            Group session · up to {event.seats.limit} people
          </li>
        )}
        {event.requiresApproval && (
          <li className="flex items-center gap-2">
            <Hourglass className="h-4 w-4" aria-hidden="true" />
            Your request will be confirmed by {host.name}
          </li>
        )}
        {locationLabels(event.locationKinds).map((label) => (
          <li key={label} className="flex items-center gap-2">
            <MapPin className="h-4 w-4" aria-hidden="true" />
            {label}
          </li>
        ))}
      </ul>
      {/* Plain text only: React escapes it, and newlines are kept by CSS. */}
      {event.description && <p className="whitespace-pre-line text-sm">{event.description}</p>}
    </div>
  );
}
