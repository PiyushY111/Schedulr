import { useQuery } from '@tanstack/react-query';
import * as React from 'react';

import { Skeleton } from '@scheduler/ui';

import { FormAlert } from '../../../components/form-field.tsx';
import { formErrorMessage } from '../../../lib/form-errors.ts';
import type { Display } from '../../email-log/lib/format.ts';
import { useNow } from '../../owner-calendar/lib/use-now.ts';
import { checksQuery, domainsQuery } from '../api.ts';

import { DkimSection } from './dkim-section.tsx';
import { DmarcSection } from './dmarc-section.tsx';
import { MtaStsSection } from './mta-sts-section.tsx';
import { RecordsSection } from './records-section.tsx';
import { SendingSection } from './sending-section.tsx';
import { WarmupSection } from './warmup-section.tsx';

const SECTIONS = [
  ['records', 'DNS records'],
  ['dkim', 'DKIM'],
  ['mta-sts', 'MTA-STS'],
  ['sending', 'Sending IP'],
  ['reputation', 'Reputation'],
  ['dmarc', 'DMARC'],
  ['warmup', 'Warm-up'],
] as const;

/** Phase 10 M10: everything about one sending domain on one page, in anchored sections. */
export function DomainPage({ display }: { display: Display }) {
  const domains = useQuery(domainsQuery);
  const now = useNow();
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const list = domains.data ?? [];
  const domain =
    list.find((item) => item.id === selectedId) ?? list.find((item) => item.isDefault) ?? list[0];
  const checks = useQuery({ ...checksQuery(domain?.id ?? ''), enabled: domain !== undefined });

  if (domains.isPending) return <Skeleton className="h-64 w-full" aria-label="Loading domains" />;
  if (domains.isError) return <FormAlert message={formErrorMessage(domains.error)} />;
  if (domain === undefined) {
    return (
      <p className="rounded-lg border p-4 text-sm">
        No sending domain yet. Add one on the server with{' '}
        <code>pnpm --filter @scheduler/mailer cli domain:add example.com --default</code>, then come
        back here for its DNS records.
      </p>
    );
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center gap-3">
        {list.length > 1 ? (
          <label className="flex items-center gap-2 text-sm font-medium">
            Domain
            <select
              className="native-select h-10 rounded-lg border border-input bg-card pl-3 pr-10 text-sm"
              value={domain.id}
              onChange={(event) => {
                setSelectedId(event.target.value);
              }}
            >
              {list.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.domain}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <p className="text-lg font-medium">{domain.domain}</p>
        )}
        <nav aria-label="Domain sections" className="flex flex-wrap gap-x-3 gap-y-1 text-sm">
          {SECTIONS.map(([id, label]) => (
            <a
              key={id}
              href={`#${id}`}
              className="text-muted-foreground underline-offset-4 hover:underline"
            >
              {label}
            </a>
          ))}
        </nav>
      </div>
      <RecordsSection domain={domain} checks={checks.data} display={display} />
      <DkimSection domain={domain} checks={checks.data} display={display} now={now} />
      <MtaStsSection key={domain.id} domain={domain} checks={checks.data} />
      <SendingSection checks={checks.data} />
      <DmarcSection domainId={domain.id} display={display} />
      <WarmupSection key={`warmup-${domain.id}`} domainId={domain.id} />
    </div>
  );
}
