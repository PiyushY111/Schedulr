import * as React from 'react';

import { detectBrowserZone, isValidZone } from '../../lib/time.ts';

const STORAGE_KEY = 'tz';

/** Storage can be missing or throw (private mode, blocked cookies): the zone still works. */
function readStored(): string | undefined {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return stored !== null && isValidZone(stored) ? stored : undefined;
  } catch {
    return undefined;
  }
}

function store(zone: string): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, zone);
  } catch {
    // Not saved: the choice still applies for this visit.
  }
}

/** The viewer's zone: the one they picked last time, else the browser's, else UTC. */
export function usePreferredZone(): [string, (zone: string) => void] {
  const [zone, setZone] = React.useState(() => readStored() ?? detectBrowserZone());
  const choose = React.useCallback((next: string) => {
    setZone(next);
    store(next);
  }, []);
  return [zone, choose];
}
