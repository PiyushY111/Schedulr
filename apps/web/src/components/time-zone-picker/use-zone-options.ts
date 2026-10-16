import * as React from 'react';

import { now } from '../../lib/clock.ts';
import { listZones, toIsoUtc } from '../../lib/time.ts';
import type { ZoneOption } from '../../lib/time.ts';

import { ZONE_ALIASES } from './zone-aliases.ts';

export interface SearchableZone extends ZoneOption {
  /** Lower-cased zone, label, offset and aliases, for substring search. */
  haystack: string;
  region: string;
}

/** ~400 zones: built once per UTC day (offsets only change with DST). */
let cached: { day: string; zones: SearchableZone[] } | undefined;

function zonesFor(day: string, at: number): SearchableZone[] {
  if (cached?.day === day) return cached.zones;
  const zones = listZones(at).map((zone) => ({
    ...zone,
    region: zone.zone.split('/')[0] ?? zone.zone,
    haystack: [
      zone.zone.replaceAll('_', ' '),
      zone.label,
      zone.offsetLabel,
      ...(ZONE_ALIASES[zone.zone] ?? []),
    ]
      .join(' ')
      .toLowerCase(),
  }));
  cached = { day, zones };
  return zones;
}

export function useZoneOptions(): SearchableZone[] {
  const at = now();
  const day = toIsoUtc(at).slice(0, 10);
  return React.useMemo(() => zonesFor(day, at), [day]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** Every zone whose name, city, offset (`+05:30`) or alias contains the query. */
export function filterZones(zones: readonly SearchableZone[], query: string): SearchableZone[] {
  const needle = query.trim().toLowerCase().replaceAll('_', ' ');
  return needle === '' ? [...zones] : zones.filter((zone) => zone.haystack.includes(needle));
}
