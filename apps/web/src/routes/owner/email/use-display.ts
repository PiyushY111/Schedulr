import { useQuery } from '@tanstack/react-query';

import { meQueryOptions } from '../../../features/auth/api.ts';
import type { Display } from '../../../features/email-log/lib/format.ts';
import { detectBrowserZone, parseZone } from '../../../lib/time.ts';

/** The owner's zone, clock and locale for the email pages. */
export function useDisplay(): Display {
  const { data: me } = useQuery(meQueryOptions);
  return {
    zone: parseZone(me?.timeZone ?? detectBrowserZone()),
    hour12: me?.timeFormat === 'H12',
    locale: me?.locale ?? 'en',
  };
}
