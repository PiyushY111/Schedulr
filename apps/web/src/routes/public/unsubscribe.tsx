import { useQuery } from '@tanstack/react-query';
import { BellOff, CheckCircle2, LinkIcon } from 'lucide-react';
import { useParams } from 'react-router-dom';

import { Button, Card, CardContent, Skeleton } from '@scheduler/ui';

import { unsubscribeQuery, useUnsubscribe } from '../../features/unsubscribe/api.ts';
import { ApiError } from '../../lib/api-client.ts';
import { formErrorMessage } from '../../lib/form-errors.ts';
import { useDocumentTitle } from '../../lib/use-document-title.ts';

import { LoadError } from './load-error.tsx';

function Panel({
  icon,
  title,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <Card className="mx-auto max-w-xl shadow-lg">
      <CardContent className="space-y-4 p-6 text-center">
        {icon}
        <h1 className="text-xl font-semibold">{title}</h1>
        {children}
      </CardContent>
    </Card>
  );
}

const iconClass = 'mx-auto h-8 w-8 text-muted-foreground';

/**
 * `/unsubscribe/:token`: the confirm page behind a reminder's unsubscribe link (Phase 7 M6).
 * Mail providers' one-click button POSTs to the API directly; people land here and confirm.
 */
export function UnsubscribeRoute() {
  const { token = '' } = useParams<{ token: string }>();
  const view = useQuery(unsubscribeQuery(token));
  const unsubscribe = useUnsubscribe(token);
  useDocumentTitle('Meeting reminders');

  const meta = <meta name="referrer" content="no-referrer" />;
  if (view.error instanceof ApiError && view.error.status === 404) {
    return (
      <>
        {meta}
        <Panel
          icon={<LinkIcon className={iconClass} aria-hidden="true" />}
          title="This link is not valid"
        >
          <p className="text-muted-foreground">
            It may be mistyped. The unsubscribe link in any reminder email works.
          </p>
        </Panel>
      </>
    );
  }
  if (view.error) {
    return (
      <>
        {meta}
        <LoadError
          onRetry={() => {
            void view.refetch();
          }}
        />
      </>
    );
  }
  if (view.isPending)
    return (
      <div aria-busy="true">
        <span className="sr-only">Loading…</span>
        <Skeleton className="mx-auto h-56 w-full max-w-xl rounded-xl" />
      </div>
    );

  if (unsubscribe.isSuccess) {
    return (
      <>
        {meta}
        <Panel
          icon={<CheckCircle2 className="mx-auto h-8 w-8 text-emerald-600" aria-hidden="true" />}
          title="You're unsubscribed"
        >
          <p role="status" className="text-muted-foreground">
            {view.data.email} will no longer get meeting reminders. Booking confirmations and
            changes still arrive.
          </p>
        </Panel>
      </>
    );
  }
  return (
    <>
      {meta}
      <Panel
        icon={<BellOff className={iconClass} aria-hidden="true" />}
        title="Stop meeting reminders?"
      >
        <p className="text-muted-foreground">
          {view.data.email} will stop getting reminder emails before meetings. Confirmations,
          reschedules and cancellations will still be sent.
        </p>
        {unsubscribe.error && (
          <p role="alert" className="text-sm text-destructive">
            {formErrorMessage(unsubscribe.error)}
          </p>
        )}
        <Button
          type="button"
          disabled={unsubscribe.isPending}
          onClick={() => {
            unsubscribe.mutate();
          }}
        >
          {unsubscribe.isPending ? 'Unsubscribing…' : 'Unsubscribe from reminders'}
        </Button>
      </Panel>
    </>
  );
}
