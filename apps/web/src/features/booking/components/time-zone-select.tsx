import { Globe } from 'lucide-react';

import { TimeZonePicker } from '../../../components/time-zone-picker/index.ts';
import type { IanaZone } from '../../../lib/time.ts';
import { zoneWithOffset } from '../lib/format.ts';

interface TimeZoneSelectProps {
  zone: IanaZone;
  /** The host fixed the zone for this event (e.g. an in-person meeting): no choice. */
  fixed: boolean;
  onChange: (zone: string) => void;
}

export function TimeZoneSelect({ zone, fixed, onChange }: TimeZoneSelectProps) {
  if (fixed) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Globe className="h-4 w-4 shrink-0" aria-hidden="true" />
        Times are shown in {zoneWithOffset(zone)}, the host&apos;s time zone for this event.
      </p>
    );
  }
  return (
    <TimeZonePicker
      id="booking-time-zone"
      label="Time zone"
      value={zone}
      onChange={onChange}
      className="min-w-0 flex-1 sm:max-w-xs"
    />
  );
}
