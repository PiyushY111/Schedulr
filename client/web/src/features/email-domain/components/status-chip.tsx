import { AlertTriangle, CheckCircle2, CircleDashed, XCircle } from 'lucide-react';

import { Badge } from '@scheduler/ui';

type Status = 'pass' | 'warn' | 'fail';

const STYLE: Record<
  Status,
  { label: string; variant: 'success' | 'outline' | 'destructive'; Icon: typeof CheckCircle2 }
> = {
  pass: { label: 'Pass', variant: 'success', Icon: CheckCircle2 },
  warn: { label: 'Warning', variant: 'outline', Icon: AlertTriangle },
  fail: { label: 'Fail', variant: 'destructive', Icon: XCircle },
};

/** A check result in words and an icon, never in colour alone. */
export function StatusChip({ status }: { status: Status | undefined }) {
  if (status === undefined) {
    return (
      <Badge variant="secondary">
        <CircleDashed aria-hidden className="size-3.5" /> Not checked
      </Badge>
    );
  }
  const { label, variant, Icon } = STYLE[status];
  return (
    <Badge variant={variant}>
      <Icon aria-hidden className="size-3.5" /> {label}
    </Badge>
  );
}
