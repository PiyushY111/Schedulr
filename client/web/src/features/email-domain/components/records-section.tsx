import { useQuery } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';

import type { DomainChecksView, EmailDomainView } from '@scheduler/shared';
import { Button, Skeleton, toast } from '@scheduler/ui';

import { FormAlert } from '../../../components/form-field.tsx';
import { formErrorMessage } from '../../../lib/form-errors.ts';
import { formatStamp } from '../../email-log/lib/format.ts';
import type { Display } from '../../email-log/lib/format.ts';
import { recordsQuery, useRecheck } from '../api.ts';
import { checkByName, checkNameFor } from '../lib/record-checks.ts';

import { CopyValueButton } from './copy-value-button.tsx';
import { DomainSection } from './section.tsx';
import { StatusChip } from './status-chip.tsx';

/** 1. DNS records: what to publish, copy-ready, with the mailer's latest verdict per record. */
export function RecordsSection({
  domain,
  checks,
  display,
}: {
  domain: EmailDomainView;
  checks: DomainChecksView | undefined;
  display: Display;
}) {
  const records = useQuery(recordsQuery(domain.id));
  const recheck = useRecheck(domain.id);
  const checked = checks?.checkedAt ?? null;

  const actions = (
    <div className="flex items-center gap-3">
      <p className="text-xs text-muted-foreground">
        {checked === null ? 'Never checked' : `Last checked ${formatStamp(checked, display)}`}
      </p>
      <Button
        variant="outline"
        size="sm"
        disabled={recheck.isPending}
        onClick={() => {
          recheck.mutate(undefined, {
            onSuccess: () => toast.success('Re-check queued: results appear in a minute.'),
            onError: (error) => toast.error(formErrorMessage(error)),
          });
        }}
      >
        <RefreshCw aria-hidden className="size-4" /> Re-check now
      </Button>
    </div>
  );

  return (
    <DomainSection
      id="records"
      title="DNS records"
      description="Publish these at your DNS provider. Long values may be pasted whole or as the strings shown."
      actions={actions}
    >
      {records.isPending ? (
        <Skeleton className="h-40 w-full" aria-label="Loading DNS records" />
      ) : records.isError ? (
        <FormAlert message={formErrorMessage(records.error)} />
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <caption className="sr-only">DNS records for {domain.domain}</caption>
            <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  Name
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Type
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Value
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Status
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {records.data.map((record) => {
                const check = checkByName(checks?.checks ?? [], checkNameFor(record, domain));
                return (
                  <tr key={`${record.type} ${record.name} ${record.value}`} className="align-top">
                    <th scope="row" className="px-3 py-2 text-left font-normal">
                      <span className="block font-mono text-xs break-all">{record.name}</span>
                      <span className="text-xs text-muted-foreground">{record.purpose}</span>
                    </th>
                    <td className="px-3 py-2 font-mono text-xs">{record.type}</td>
                    <td className="px-3 py-2">
                      <div className="flex items-start gap-1">
                        <div className="min-w-0 space-y-1 font-mono text-xs break-all">
                          {(record.strings ?? [record.value]).map((part, i) => (
                            <p key={i}>{record.strings === undefined ? part : `"${part}"`}</p>
                          ))}
                          {record.note !== undefined && (
                            <p className="font-sans text-muted-foreground">{record.note}</p>
                          )}
                        </div>
                        <CopyValueButton
                          value={record.value}
                          label={`${record.type} value for ${record.name}`}
                        />
                      </div>
                    </td>
                    <td className="px-3 py-2">
                      {check === undefined && checkNameFor(record, domain) === null ? (
                        <span className="text-xs text-muted-foreground">—</span>
                      ) : (
                        <span title={check?.detail}>
                          <StatusChip status={check?.status} />
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </DomainSection>
  );
}
