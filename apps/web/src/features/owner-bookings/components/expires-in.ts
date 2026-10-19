import { now } from '../../../lib/clock.ts';
import { fromIsoUtc } from '../../../lib/time.ts';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

/** Phase 12 M2: how long a request still waits — `Expires in 5 h`, `in 20 min`, `Expired`. */
export function expiresIn(iso: string): string {
  const left = fromIsoUtc(iso) - now();
  if (left <= 0) return 'Expired';
  if (left < HOUR_MS) return `Expires in ${String(Math.max(1, Math.round(left / MINUTE_MS)))} min`;
  return `Expires in ${String(Math.round(left / HOUR_MS))} h`;
}
