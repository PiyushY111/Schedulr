import { parseZone } from '../../../time';
import type { IanaZone } from '../../../time';

/** Zones the properties run over: no DST, northern and southern DST, 45-minute offset, 30-minute DST. */
export const ZONES: readonly IanaZone[] = [
  'Asia/Kolkata',
  'America/New_York',
  'Europe/London',
  'Australia/Sydney',
  'UTC',
  'Asia/Kathmandu',
  'Australia/Lord_Howe',
].map(parseZone);

/** 2026 DST transitions (UTC) of the zones above; `now` is sampled around them. */
export const TRANSITIONS_2026 = [
  '2026-03-08T07:00:00Z', // New York spring forward
  '2026-11-01T06:00:00Z', // New York fall back
  '2026-03-29T01:00:00Z', // London spring forward
  '2026-10-25T01:00:00Z', // London fall back
  '2026-04-04T16:00:00Z', // Sydney fall back
  '2026-10-03T16:00:00Z', // Sydney spring forward
  '2026-04-04T15:00:00Z', // Lord Howe fall back (02:00 → 01:30)
  '2026-10-03T15:30:00Z', // Lord Howe spring forward (02:00 → 02:30)
] as const;
