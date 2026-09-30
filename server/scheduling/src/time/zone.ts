import { IANAZone } from 'luxon';

import { InvalidZoneError } from './errors';
import type { EpochMs, IanaZone } from './types';

/**
 * Same shape rule as the shared `timeZoneSchema`: each segment starts with a capital, so wrongly cased
 * names (which Luxon accepts and keeps as typed) are rejected rather than stored.
 */
const ZONE_FORMAT = /^(?:UTC|[A-Z][\w+-]*(?:\/[A-Z][\w+-]*)*)$/;
/** Fixed offsets such as `GMT+5` or `UTC+05:30` are not zones people live in. */
const FIXED_OFFSET = /^(?:UTC|GMT)[+-]/;

export function isValidZone(zone: string): zone is IanaZone {
  return ZONE_FORMAT.test(zone) && !FIXED_OFFSET.test(zone) && IANAZone.isValidZone(zone);
}

export function parseZone(zone: string): IanaZone {
  if (!isValidZone(zone)) throw new InvalidZoneError(zone);
  return zone;
}

/** Offset of `zone` at `instant`, in minutes east of UTC. */
export const offsetAt = (zone: IanaZone, instant: EpochMs): number =>
  IANAZone.create(zone).offset(instant);

export function zoneOffsetLabel(offsetMinutes: number): string {
  const sign = offsetMinutes < 0 ? '-' : '+';
  const abs = Math.abs(offsetMinutes);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `GMT${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

export interface ZoneOption {
  zone: IanaZone;
  /** `Asia/Kolkata` → `Asia / Kolkata`, for grouping by region. */
  label: string;
  offsetMinutes: number;
  offsetLabel: string;
}

/**
 * ICU (and so `Intl.supportedValuesOf`) still reports some renamed zones by their old ids. People
 * look for, and we store, the current IANA names.
 */
const RENAMED_ZONES: Readonly<Record<string, string>> = {
  'Asia/Calcutta': 'Asia/Kolkata',
  'Asia/Katmandu': 'Asia/Kathmandu',
  'Asia/Saigon': 'Asia/Ho_Chi_Minh',
  'Asia/Rangoon': 'Asia/Yangon',
  'Asia/Dacca': 'Asia/Dhaka',
  'Asia/Thimbu': 'Asia/Thimphu',
  'Asia/Ujung_Pandang': 'Asia/Makassar',
  'Asia/Ulan_Bator': 'Asia/Ulaanbaatar',
  'Europe/Kiev': 'Europe/Kyiv',
  'Europe/Uzhgorod': 'Europe/Kyiv',
  'Europe/Zaporozhye': 'Europe/Kyiv',
  'America/Buenos_Aires': 'America/Argentina/Buenos_Aires',
  'America/Catamarca': 'America/Argentina/Catamarca',
  'America/Cordoba': 'America/Argentina/Cordoba',
  'America/Jujuy': 'America/Argentina/Jujuy',
  'America/Mendoza': 'America/Argentina/Mendoza',
  'America/Indianapolis': 'America/Indiana/Indianapolis',
  'America/Louisville': 'America/Kentucky/Louisville',
  'America/Godthab': 'America/Nuuk',
  'Atlantic/Faeroe': 'Atlantic/Faroe',
  'Pacific/Enderbury': 'Pacific/Kanton',
  'Pacific/Ponape': 'Pacific/Pohnpei',
  'Pacific/Truk': 'Pacific/Chuuk',
};

/** The current name, if this runtime's tz data knows it; otherwise the name as given. */
const currentName = (zone: string): string => {
  const renamed = RENAMED_ZONES[zone];
  return renamed !== undefined && isValidZone(renamed) ? renamed : zone;
};

/**
 * Every zone the runtime knows plus `UTC`, by current IANA name, sorted by offset **at `now`**
 * (it moves with DST), then name.
 */
export function listZones(now: EpochMs): ZoneOption[] {
  const names = new Set([...Intl.supportedValuesOf('timeZone').map(currentName), 'UTC']);
  return [...names]
    .filter(isValidZone)
    .map((zone) => {
      const offsetMinutes = offsetAt(zone, now);
      return {
        zone,
        label: zone.replaceAll('/', ' / ').replaceAll('_', ' '),
        offsetMinutes,
        offsetLabel: zoneOffsetLabel(offsetMinutes),
      };
    })
    .sort((a, b) => a.offsetMinutes - b.offsetMinutes || a.zone.localeCompare(b.zone));
}
