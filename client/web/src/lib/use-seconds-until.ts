import * as React from 'react';

import { now } from './clock.ts';

const TICK_MS = 1000;

/** Whole seconds until `until` (epoch ms), ticking once a second; 0 when passed or unset. */
export function useSecondsUntil(until: number | undefined): number {
  const [current, setCurrent] = React.useState(now);
  // A new deadline re-reads the clock during render (not in an effect), so the first frame is
  // already right instead of counting from a stale tick.
  const [seenUntil, setSeenUntil] = React.useState(until);
  if (seenUntil !== until) {
    setSeenUntil(until);
    setCurrent(now());
  }
  React.useEffect(() => {
    if (until === undefined) return undefined;
    const timer = window.setInterval(() => {
      setCurrent(now());
    }, TICK_MS);
    return () => {
      window.clearInterval(timer);
    };
  }, [until]);
  return until === undefined ? 0 : Math.max(0, Math.ceil((until - current) / TICK_MS));
}
