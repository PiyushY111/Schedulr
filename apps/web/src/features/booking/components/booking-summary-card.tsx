import { CalendarDays, Clock, Globe, MapPin } from 'lucide-react';
import { Link } from 'react-router-dom';

import type { IanaZone } from '../../../lib/time.ts';
import { locationLabels, zoneWithOffset } from '../lib/format.ts';
import { describeWhen } from '../lib/when.ts';

interface BookingSummaryCardProps {
  title: string;
  hostName: string;
  startUtc: string;
  endUtc: string;
  zone: IanaZone;
  hour12: boolean;
  locale: string;
  locationKinds: readonly string[];
  /** Back to the date and time step, choices kept. */
  changeHref?: string | undefined;
}

export function BookingSummaryCard({
  title,
  hostName,
  startUtc,
  endUtc,
  zone,
  hour12,
  locale,
  locationKinds,
  changeHref,
}: BookingSummaryCardProps) {
  const when = describeWhen(startUtc, endUtc, zone, hour12, locale);
  return (
    <section aria-label="Your booking" className="space-y-3 rounded-lg border bg-muted/30 p-4">
      <p className="text-sm text-muted-foreground">{hostName}</p>
      <h1 className="text-xl font-bold tracking-tight">{title}</h1>
      <ul className="space-y-2 text-sm">
        <li className="flex items-center gap-2">
          <CalendarDays className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          {when.day}
        </li>
        <li className="flex items-center gap-2">
          <Clock className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          {when.time}
        </li>
        <li className="flex items-center gap-2">
          <Globe className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          {zoneWithOffset(zone)}
        </li>
        {locationLabels(locationKinds).map((label) => (
          <li key={label} className="flex items-center gap-2">
            <MapPin className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            {label}
          </li>
        ))}
      </ul>
      {changeHref && (
        <Link
          to={changeHref}
          className="text-sm font-medium text-primary underline-offset-4 hover:underline"
        >
          Change date or time
        </Link>
      )}
    </section>
  );
}
