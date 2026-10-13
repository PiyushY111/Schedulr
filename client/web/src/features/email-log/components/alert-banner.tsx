import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';

import { openAlertsQuery } from '../api.ts';

/** Phase 10 M7: the owner layout's banner while a critical email alert is open. */
export function EmailAlertBanner() {
  const alerts = useQuery(openAlertsQuery);
  const critical = (alerts.data ?? []).filter((alert) => alert.severity === 'CRITICAL');
  const [first] = critical;
  if (first === undefined) return null;
  const more = critical.length - 1;
  return (
    <div
      role="alert"
      aria-labelledby="email-alert-banner"
      className="flex flex-wrap items-center justify-between gap-2 border-b border-destructive/40 bg-destructive/10 px-4 py-2 text-sm sm:px-6"
    >
      <p>
        <span id="email-alert-banner" className="font-semibold">
          Email delivery problem:
        </span>{' '}
        {first.title}
        {more > 0 ? ` (and ${String(more)} more)` : ''}
      </p>
      <Link to="/app/email" className="font-medium underline underline-offset-4">
        Open email overview
      </Link>
    </div>
  );
}
