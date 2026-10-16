import { useQuery } from '@tanstack/react-query';

import { Skeleton } from '@scheduler/ui';

import { FormAlert } from '../../../components/form-field.tsx';
import { openAlertsQuery, statsQuery } from '../../../features/email-log/api.ts';
import { AlertsList } from '../../../features/email-log/components/alerts-list.tsx';
import { DailyChart } from '../../../features/email-log/components/daily-chart.tsx';
import { EmailHeader } from '../../../features/email-log/components/email-nav.tsx';
import { TestSendDialog } from '../../../features/email-log/components/test-send-dialog.tsx';
import {
  fillDays,
  lastUtcDays,
  PROVIDER_LABELS,
  rate,
  totalsOf,
} from '../../../features/email-log/lib/stats.ts';
import { now } from '../../../lib/clock.ts';
import { formErrorMessage } from '../../../lib/form-errors.ts';
import { useDocumentTitle } from '../../../lib/use-document-title.ts';

import { useDisplay } from './use-display.ts';

const DAYS = 7;

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border bg-card p-5">
      <dt className="text-sm font-semibold text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-3xl font-bold tracking-tight tabular-nums">{value}</dd>
    </div>
  );
}

/** `/app/email` (Phase 10 M7): the last 7 UTC days of delivery, by day and provider, and alerts. */
export function EmailOverviewPage() {
  useDocumentTitle('Email');
  const display = useDisplay();
  const days = lastUtcDays(now(), DAYS);
  const from = days[0] ?? '';
  const to = days.at(-1) ?? '';
  const daily = useQuery(statsQuery(from, to, 'day'));
  const providers = useQuery(statsQuery(from, to, 'provider'));
  const alerts = useQuery(openAlertsQuery);
  const rows = fillDays(days, daily.data ?? []);
  const totals = totalsOf(rows);
  const error = daily.error ?? providers.error ?? alerts.error;

  return (
    <div className="space-y-8">
      <EmailHeader
        description="How your mail is getting through. Days are UTC."
        actions={<TestSendDialog />}
      />
      {error !== null && <FormAlert message={formErrorMessage(error)} />}
      {alerts.data !== undefined && <AlertsList alerts={alerts.data} display={display} />}
      {daily.data === undefined ? (
        <div role="status" aria-label="Loading delivery numbers">
          <Skeleton className="h-64 w-full rounded-xl" />
        </div>
      ) : (
        <>
          <section aria-labelledby="email-kpis" className="space-y-3">
            <h2 id="email-kpis" className="text-xl font-bold tracking-tight">
              Last 7 days
            </h2>
            <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Tile label="Sent" value={String(totals.sent)} />
              <Tile label="Delivered" value={rate(totals.delivered, totals.sent)} />
              <Tile label="Bounce rate" value={rate(totals.bounced, totals.sent)} />
              <Tile label="Complaint rate" value={rate(totals.complained, totals.delivered, 2)} />
            </dl>
          </section>
          <section aria-labelledby="email-daily" className="space-y-3">
            <h2 id="email-daily" className="text-xl font-bold tracking-tight">
              Per day
            </h2>
            <DailyChart rows={rows} />
          </section>
        </>
      )}
      {providers.data !== undefined && providers.data.length > 0 && (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table aria-label="By provider" className="w-full text-sm tabular-nums">
            <thead className="bg-muted/50 text-left text-xs font-semibold text-muted-foreground">
              <tr>
                {['Provider', 'Sent', 'Delivered', 'Bounced', 'Spam complaints'].map((h) => (
                  <th key={h} scope="col" className="px-3 py-2 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y">
              {providers.data.map((row) => (
                <tr key={row.key}>
                  <th scope="row" className="px-3 py-2 text-left font-medium">
                    {PROVIDER_LABELS[row.key] ?? row.key}
                  </th>
                  <td className="px-3 py-2">{row.sent}</td>
                  <td className="px-3 py-2">{rate(row.delivered, row.sent)}</td>
                  <td className="px-3 py-2">{row.bounced}</td>
                  <td className="px-3 py-2">{row.complained}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
