import { useQuery } from '@tanstack/react-query';

import { Badge, Skeleton } from '@scheduler/ui';

import { FormAlert } from '../../../components/form-field.tsx';
import { formErrorMessage } from '../../../lib/form-errors.ts';
import { formatStamp } from '../../email-log/lib/format.ts';
import type { Display } from '../../email-log/lib/format.ts';
import { dmarcQuery } from '../api.ts';

import { DomainSection } from './section.tsx';

const percent = (rate: number | null) => (rate === null ? '—' : `${(rate * 100).toFixed(1)} %`);
const MAX_REPORTS_SHOWN = 10;

/** 6. DMARC: what receivers saw over 30 days, who sends as this domain, the reports received. */
export function DmarcSection({ domainId, display }: { domainId: string; display: Display }) {
  const summary = useQuery(dmarcQuery(domainId));
  return (
    <DomainSection
      id="dmarc"
      title="DMARC"
      description="Aggregate reports from Gmail, Outlook, Yahoo and others, last 30 days."
    >
      {summary.isPending ? (
        <Skeleton className="h-32 w-full" aria-label="Loading DMARC reports" />
      ) : summary.isError ? (
        <FormAlert message={formErrorMessage(summary.error)} />
      ) : summary.data.messages === 0 ? (
        <p className="text-sm text-muted-foreground">
          No reports yet. They arrive daily at dmarc@ your bounce domain once DMARC’s rua points
          there (see DNS records).
        </p>
      ) : (
        <>
          <dl className="grid gap-3 sm:grid-cols-4">
            {[
              ['Messages reported', summary.data.messages.toLocaleString(display.locale)],
              ['Our mail passing DMARC', percent(summary.data.oursPassRate)],
              ['DKIM aligned', percent(summary.data.dkimPassRate)],
              ['SPF aligned', percent(summary.data.spfPassRate)],
            ].map(([label, value]) => (
              <div key={label} className="rounded-lg border p-3">
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="text-xl font-semibold">{value}</dd>
              </div>
            ))}
          </dl>
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
              <caption className="sr-only">Volume by source IP</caption>
              <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">
                    Source IP
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">
                    Messages
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">
                    DKIM pass
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">
                    SPF pass
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {summary.data.sources.map((source) => (
                  <tr key={source.ip}>
                    <th scope="row" className="px-3 py-2 text-left font-normal">
                      <span className="font-mono text-xs">{source.ip}</span>{' '}
                      {source.ours ? (
                        <Badge variant="success">Our mailer</Badge>
                      ) : source.spoofing ? (
                        <Badge variant="destructive">Unknown sender, failing</Badge>
                      ) : (
                        <Badge variant="outline">Unknown sender</Badge>
                      )}
                    </th>
                    <td className="px-3 py-2 text-right">{source.messages}</td>
                    <td className="px-3 py-2 text-right">{source.dkimPass}</td>
                    <td className="px-3 py-2 text-right">{source.spfPass}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul aria-label="Recent DMARC reports" className="space-y-1 text-xs text-muted-foreground">
            {summary.data.reports.slice(0, MAX_REPORTS_SHOWN).map((report) => (
              <li key={report.id}>
                {report.orgName}: {report.messages} messages, {formatStamp(report.beginAt, display)}{' '}
                – {formatStamp(report.endAt, display)}
              </li>
            ))}
          </ul>
        </>
      )}
    </DomainSection>
  );
}
