import { useSecondsUntil } from '../lib/use-seconds-until.ts';

/** Toast body for a 429: counts down to `until` (epoch ms), then says it is fine to retry. */
export function RateLimitedMessage({ until }: { until: number }) {
  const seconds = useSecondsUntil(until);
  return (
    <span>
      {seconds > 0
        ? `Too many requests. Please try again in ${String(seconds)}s.`
        : 'You can try again now.'}
    </span>
  );
}
