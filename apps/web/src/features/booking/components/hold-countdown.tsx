import * as React from 'react';

import { now } from '../../../lib/clock.ts';
import { fromIsoUtc } from '../../../lib/time.ts';

const TICK_MS = 1000;
const SECONDS_PER_MINUTE = 60;

/** "Held for 4:32"; once expired, a warning — the form still submits (the database decides). */
export function HoldCountdown({ expiresAt }: { expiresAt: string }) {
  const [current, setCurrent] = React.useState(now);
  React.useEffect(() => {
    const timer = window.setInterval(() => {
      setCurrent(now());
    }, TICK_MS);
    return () => {
      window.clearInterval(timer);
    };
  }, []);

  const seconds = Math.max(0, Math.ceil((fromIsoUtc(expiresAt) - current) / TICK_MS));
  if (seconds === 0) {
    return (
      <p role="status" className="text-sm text-amber-700 dark:text-amber-400">
        Your hold on this time has ended. You can still book it if it is free.
      </p>
    );
  }
  const minutes = Math.floor(seconds / SECONDS_PER_MINUTE);
  const rest = String(seconds % SECONDS_PER_MINUTE).padStart(2, '0');
  return (
    <p className="text-sm text-muted-foreground">
      Held for you for{' '}
      <span className="font-medium tabular-nums">
        {minutes}:{rest}
      </span>
    </p>
  );
}
