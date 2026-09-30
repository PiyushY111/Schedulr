import type { IanaZone } from './types';
import { isValidZone } from './zone';

/** The runtime's zone (the browser's, in the web app), or UTC when it is missing or unusable. */
export function detectBrowserZone(): IanaZone {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone as string | undefined;
  return zone !== undefined && isValidZone(zone) ? zone : ('UTC' as IanaZone);
}
