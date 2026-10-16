import * as React from 'react';

import { MTA_STS_MODE_VALUES, mtaStsUpdateSchema } from '@scheduler/shared';
import type { DomainChecksView, EmailDomainView, MtaStsModeValue } from '@scheduler/shared';
import { Button, toast } from '@scheduler/ui';

import { formErrorMessage } from '../../../lib/form-errors.ts';
import { useSetMtaSts } from '../api.ts';
import { checkByName } from '../lib/record-checks.ts';

import { CopyValueButton } from './copy-value-button.tsx';
import { DomainSection } from './section.tsx';
import { StatusChip } from './status-chip.tsx';

const MODE_LABEL: Record<MtaStsModeValue, string> = {
  testing: 'Testing (report only)',
  enforce: 'Enforce',
  none: 'Off',
};

const policyText = (mode: string, mx: readonly string[]) =>
  ['version: STSv1', `mode: ${mode}`, ...mx.map((host) => `mx: ${host}`), 'max_age: 604800'].join(
    '\n',
  );

/** 3. MTA-STS & TLS-RPT: TLS for mail sent *to* this domain (optional hardening). */
export function MtaStsSection({
  domain,
  checks,
}: {
  domain: EmailDomainView;
  checks: DomainChecksView | undefined;
}) {
  const save = useSetMtaSts(domain.id);
  const [mode, setMode] = React.useState<MtaStsModeValue>(domain.mtaSts.mode);
  const [mx, setMx] = React.useState(domain.mtaSts.mx.join('\n'));
  const [error, setError] = React.useState<string | null>(null);
  const hosts = mx.split(/[\s,]+/).filter((host) => host !== '');
  const rows = checks?.checks ?? [];

  const submit = (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = mtaStsUpdateSchema.safeParse({ mode, mx: hosts });
    if (!parsed.success) {
      setError('List at least one MX host (or *.host), one per line.');
      return;
    }
    setError(null);
    save.mutate(parsed.data, { onError: (failure) => toast.error(formErrorMessage(failure)) });
  };

  return (
    <DomainSection
      id="mta-sts"
      title="MTA-STS & TLS-RPT"
      description="Tells other servers to deliver mail to this domain over verified TLS only. Start in testing for 14 days, then enforce."
    >
      <dl className="grid gap-3 sm:grid-cols-2">
        {(['mta-sts', 'tls-rpt'] as const).map((name) => {
          const check = checkByName(rows, name);
          return (
            <div key={name} className="rounded-lg border p-3">
              <dt className="flex items-center justify-between gap-2 text-sm font-medium">
                {name === 'mta-sts' ? 'MTA-STS' : 'TLS-RPT'} <StatusChip status={check?.status} />
              </dt>
              <dd className="mt-1 text-xs break-all text-muted-foreground">
                {check?.detail ?? 'Not checked yet.'}
              </dd>
            </div>
          );
        })}
      </dl>
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={submit} noValidate>
        <div className="space-y-1.5">
          <label htmlFor="mta-sts-mode" className="text-sm font-medium">
            Mode
          </label>
          <select
            id="mta-sts-mode"
            className="native-select block h-10 w-full rounded-lg border border-input bg-card pl-3 pr-10 text-sm"
            value={mode}
            onChange={(event) => {
              setMode(event.target.value as MtaStsModeValue);
            }}
          >
            {MTA_STS_MODE_VALUES.map((value) => (
              <option key={value} value={value}>
                {MODE_LABEL[value]}
              </option>
            ))}
          </select>
          <label htmlFor="mta-sts-mx" className="block pt-2 text-sm font-medium">
            Inbound MX hosts
          </label>
          <textarea
            id="mta-sts-mx"
            rows={3}
            className="block w-full rounded-md border bg-background px-2 py-1 font-mono text-xs"
            value={mx}
            aria-describedby="mta-sts-mx-hint"
            onChange={(event) => {
              setMx(event.target.value);
            }}
          />
          <p id="mta-sts-mx-hint" className="text-xs text-muted-foreground">
            One per line, e.g. aspmx.l.google.com and *.aspmx.l.google.com.
          </p>
          {error !== null && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <Button type="submit" size="sm" disabled={save.isPending}>
            Save policy
          </Button>
        </div>
        <div className="space-y-1.5">
          <p className="text-sm font-medium">Policy preview</p>
          <pre aria-label="MTA-STS policy preview" className="rounded-md bg-muted p-2 text-xs">
            {policyText(mode, hosts)}
          </pre>
          {save.data !== undefined && (
            <div className="space-y-1 text-xs">
              <p>Publish the new id at {save.data.record.name}:</p>
              <div className="flex items-start gap-1 font-mono break-all">
                <span>{save.data.record.value}</span>
                <CopyValueButton value={save.data.record.value} label="MTA-STS TXT value" />
              </div>
            </div>
          )}
        </div>
      </form>
    </DomainSection>
  );
}
