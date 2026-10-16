import * as React from 'react';

import { now } from '../../../lib/clock.ts';

/** The wall clock, re-read every `everyMs` (the now-line moves once a minute). */
export function useNow(everyMs = 60_000): number {
  const [current, setCurrent] = React.useState(now);
  React.useEffect(() => {
    const timer = window.setInterval(() => {
      setCurrent(now());
    }, everyMs);
    return () => {
      window.clearInterval(timer);
    };
  }, [everyMs]);
  return current;
}
