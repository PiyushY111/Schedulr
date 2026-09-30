import * as React from 'react';

import { browserLocale, localeUsesHour12 } from '../lib/format.ts';

const STORAGE_KEY = 'time-format';

export type TimeFormat = '12' | '24';

export const isTimeFormat = (value: unknown): value is TimeFormat =>
  value === '12' || value === '24';

function readStored(): TimeFormat | undefined {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return isTimeFormat(stored) ? stored : undefined;
  } catch {
    return undefined;
  }
}

function store(format: TimeFormat): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, format);
  } catch {
    // Not saved: the choice still applies for this visit.
  }
}

/** The viewer's 12/24-hour choice: remembered, else the locale's habit. */
export function usePreferredTimeFormat(): [TimeFormat, (format: TimeFormat) => void] {
  const [format, setFormat] = React.useState<TimeFormat>(
    () => readStored() ?? (localeUsesHour12(browserLocale()) ? '12' : '24'),
  );
  const choose = React.useCallback((next: TimeFormat) => {
    setFormat(next);
    store(next);
  }, []);
  return [format, choose];
}
