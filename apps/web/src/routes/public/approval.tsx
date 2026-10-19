import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, Clock, LinkIcon, XCircle } from 'lucide-react';
import * as React from 'react';
import { useParams } from 'react-router-dom';

import type { PublicApprovalView } from '@scheduler/shared';
import { Button, Card, CardContent, Label, Skeleton, Textarea } from '@scheduler/ui';

import { FormAlert } from '../../components/form-field.tsx';
import { approvalQuery, useActOnApproval } from '../../features/approvals/api.ts';
import { browserLocale, zoneWithOffset } from '../../features/booking/lib/format.ts';
import { describeWhen } from '../../features/booking/lib/when.ts';
import { ApiError } from '../../lib/api-client.ts';
import { formErrorMessage } from '../../lib/form-errors.ts';
import { parseZone } from '../../lib/time.ts';
import { useDocumentTitle } from '../../lib/use-document-title.ts';

import { LoadError } from './load-error.tsx';

const NOTE_MAX = 1000;
const iconClass = 'mx-auto h-8 w-8 text-muted-foreground';

function Panel({
  icon,
  title,
  children,
}: {
  icon?: React.ReactNode;
  title: string;
  children?: React.ReactNode;
}) {
  return (
    <Card className="mx-auto max-w-xl shadow-lg">
      <CardContent className="space-y-4 p-6">
        {icon}
        <h1 className="text-center text-xl font-semibold">{title}</h1>
        {children}
      </CardContent>
    </Card>
  );
}

const DECIDED: Record<Exclude<PublicApprovalView['status'], 'PENDING'>, string> = {
  CONFIRMED: 'This request is approved',
  DECLINED: 'This request was declined',
  EXPIRED: 'This request expired',
  CANCELLED: 'This request was withdrawn',
};

/**
 * `/a/:token` (Phase 12 M2): the page behind the owner's Approve / Decline email buttons. Opening
 * it changes nothing (mail scanners open links); the button does the action once.
 */
export function ApprovalRoute() {
  const { token = '' } = useParams<{ token: string }>();
  const view = useQuery(approvalQuery(token));
  const act = useActOnApproval(token);
  const [note, setNote] = React.useState('');
  const locale = browserLocale();
  useDocumentTitle('Booking request');

  const status = view.error instanceof ApiError ? view.error.status : null;
  if (view.isPending) return <Skeleton className="mx-auto h-64 w-full max-w-xl rounded-xl" />;
  if (status === 410 || status === 404) {
    return (
      <Panel
        icon={<LinkIcon className={iconClass} aria-hidden="true" />}
        title="This link is no longer valid"
      >
        <p className="text-center text-muted-foreground">
          Open the request from your bookings instead.
        </p>
      </Panel>
    );
  }
  if (view.isError) return <LoadError onRetry={() => void view.refetch()} />;

  const request = view.data;
  const zone = parseZone(request.timeZone);
  const when = describeWhen(request.startUtc, request.endUtc, zone, false, locale);
  const summary = (
    <p className="text-center">
      <span className="font-semibold">{request.inviteeName}</span> · {request.title}
      <span className="block text-muted-foreground">
        {when.day}, {when.time} ({zoneWithOffset(zone)})
      </span>
    </p>
  );

  if (request.status !== 'PENDING') {
    const icon =
      request.status === 'CONFIRMED' ? (
        <CheckCircle2 className={iconClass} aria-hidden="true" />
      ) : (
        <XCircle className={iconClass} aria-hidden="true" />
      );
    return (
      <Panel icon={icon} title={DECIDED[request.status]}>
        {summary}
      </Panel>
    );
  }

  const approving = request.action === 'approve';
  const expired = act.error instanceof ApiError && act.error.code === 'APPROVAL_EXPIRED';
  return (
    <Panel
      icon={<Clock className={iconClass} aria-hidden="true" />}
      title={approving ? `Approve ${request.inviteeName}?` : `Decline ${request.inviteeName}?`}
    >
      {summary}
      {!approving && (
        <div className="space-y-1.5">
          <Label htmlFor="decline-note">
            Note to {request.inviteeName}
            <span className="ml-1 text-xs font-normal text-muted-foreground">(optional)</span>
          </Label>
          <Textarea
            id="decline-note"
            maxLength={NOTE_MAX}
            value={note}
            onChange={(event) => {
              setNote(event.target.value);
            }}
          />
        </div>
      )}
      {act.isError && (
        <FormAlert
          message={
            expired ? 'This request expired before it was answered.' : formErrorMessage(act.error)
          }
        />
      )}
      <Button
        type="button"
        className="w-full"
        variant={approving ? 'default' : 'destructive'}
        disabled={act.isPending || expired}
        onClick={() => {
          act.mutate(approving || note.trim() === '' ? {} : { reason: note.trim() });
        }}
      >
        {approving ? 'Approve request' : 'Decline request'}
      </Button>
    </Panel>
  );
}
