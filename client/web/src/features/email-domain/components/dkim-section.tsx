import type {
  DkimKeyStatusValue,
  DkimRotationView,
  DomainChecksView,
  EmailDomainView,
} from '@scheduler/shared';
import { Badge, Button, toast } from '@scheduler/ui';

import { formErrorMessage } from '../../../lib/form-errors.ts';
import { fromIsoUtc } from '../../../lib/time.ts';
import { formatStamp } from '../../email-log/lib/format.ts';
import type { Display } from '../../email-log/lib/format.ts';
import { useCancelRotation, useRotateDkim } from '../api.ts';
import { checkByName } from '../lib/record-checks.ts';

import { CopyValueButton } from './copy-value-button.tsx';
import { DomainSection } from './section.tsx';
import { StatusChip } from './status-chip.tsx';

const STATUS_LABEL: Record<DkimKeyStatusValue, string> = {
  PENDING_DNS: 'Waiting for DNS',
  ACTIVE: 'Signing',
  RETIRING: 'Retiring',
  RETIRED: 'Retired',
};

const DAY_MS = 86_400_000;

/** 2. DKIM: the signing key, its age and the rotation (publish → verify → activate → retire). */
export function DkimSection({
  domain,
  checks,
  display,
  now,
}: {
  domain: EmailDomainView;
  checks: DomainChecksView | undefined;
  display: Display;
  now: number;
}) {
  const rotate = useRotateDkim(domain.id);
  const cancel = useCancelRotation(domain.id);
  const active = domain.dkimKeys.find((key) => key.status === 'ACTIVE');
  const pending = domain.dkimKeys.find((key) => key.status === 'PENDING_DNS');
  const rotation = checkByName(checks?.checks ?? [], 'dkim-rotation');
  const started: DkimRotationView | undefined = rotate.data;
  const activatedAt = active?.activatedAt ?? null;
  const ageDays =
    activatedAt === null ? null : Math.floor((now - fromIsoUtc(activatedAt)) / DAY_MS);

  return (
    <DomainSection
      id="dkim"
      title="DKIM"
      description="Rotate the signing key yearly. The old key keeps verifying for 7 days after the switch."
      actions={
        pending === undefined && started === undefined ? (
          <Button
            size="sm"
            variant="outline"
            disabled={rotate.isPending || active === undefined}
            onClick={() => {
              rotate.mutate(undefined, {
                onError: (error) => toast.error(formErrorMessage(error)),
              });
            }}
          >
            Rotate key
          </Button>
        ) : (
          <Button
            size="sm"
            variant="ghost"
            disabled={cancel.isPending}
            onClick={() => {
              cancel.mutate(undefined, {
                onError: (error) => toast.error(formErrorMessage(error)),
              });
            }}
          >
            Cancel rotation
          </Button>
        )
      }
    >
      <p className="text-sm">
        {active === undefined ? (
          'No signing key yet.'
        ) : (
          <>
            Signing with selector <code>{active.selector}</code>
            {ageDays !== null && <> for {ageDays} days</>}.
          </>
        )}
      </p>
      {(pending !== undefined || started !== undefined) && (
        <div className="space-y-2 rounded-lg border p-3 text-sm">
          <p className="flex flex-wrap items-center gap-2 font-medium">
            New key <code>{pending?.selector ?? started?.selector}</code>{' '}
            <StatusChip status={rotation?.status ?? 'warn'} />
          </p>
          <p className="text-muted-foreground">
            {rotation?.detail ??
              'Publish its TXT record (listed under DNS records), then Re-check. It activates once every resolver serves it.'}
          </p>
          {started !== undefined && (
            <div className="flex items-start gap-1 font-mono text-xs break-all">
              <span>
                {started.record.name} TXT {started.record.value}
              </span>
              <CopyValueButton
                value={started.record.value}
                label={`new DKIM value for ${started.selector}`}
              />
            </div>
          )}
        </div>
      )}
      <ol aria-label="DKIM keys" className="space-y-1 text-sm">
        {domain.dkimKeys.map((key) => (
          <li key={key.id} className="flex flex-wrap items-center gap-2">
            <code>{key.selector}</code>
            <Badge variant={key.status === 'ACTIVE' ? 'success' : 'secondary'}>
              {STATUS_LABEL[key.status]}
            </Badge>
            <span className="text-xs text-muted-foreground">
              {key.retiredAt !== null
                ? `retired ${formatStamp(key.retiredAt, display)}, its TXT record can be deleted`
                : key.retireAfter !== null
                  ? `retires ${formatStamp(key.retireAfter, display)}`
                  : key.activatedAt !== null
                    ? `active since ${formatStamp(key.activatedAt, display)}`
                    : ''}
            </span>
          </li>
        ))}
      </ol>
    </DomainSection>
  );
}
