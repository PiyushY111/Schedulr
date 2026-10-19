import { useQuery } from '@tanstack/react-query';
import { Hourglass } from 'lucide-react';
import { useParams } from 'react-router-dom';

import { Button, Card, CardContent, Skeleton } from '@scheduler/ui';

import { FormAlert } from '../../components/form-field.tsx';
import { longDate } from '../../features/availability/lib/calendar.ts';
import { browserLocale } from '../../features/booking/lib/format.ts';
import { describeWhen } from '../../features/booking/lib/when.ts';
import { useLeaveWaitlist, waitlistLeaveQuery } from '../../features/waitlist/api.ts';
import { ApiError } from '../../lib/api-client.ts';
import { formErrorMessage } from '../../lib/form-errors.ts';
import { parseZone } from '../../lib/time.ts';
import { useDocumentTitle } from '../../lib/use-document-title.ts';
import { NotFound } from '../not-found.tsx';

import { LoadError } from './load-error.tsx';

/**
 * `/waitlist/leave/:token` (Phase 13 M6): the link in the "joined" email. Opening it changes
 * nothing; the button takes the person off the waitlist (an offer they hold goes to the next).
 */
export function WaitlistLeaveRoute() {
  const { token = '' } = useParams<{ token: string }>();
  const view = useQuery(waitlistLeaveQuery(token));
  const leave = useLeaveWaitlist(token);
  const locale = browserLocale();
  useDocumentTitle('Leave the waitlist');

  if (view.isPending) return <Skeleton className="mx-auto h-64 w-full max-w-xl rounded-xl" />;
  if (view.error instanceof ApiError && view.error.status === 404) return <NotFound />;
  if (view.isError) return <LoadError onRetry={() => void view.refetch()} />;

  const entry = view.data;
  const zone = parseZone(entry.timeZone);
  const when =
    entry.target.type === 'SLOT'
      ? (() => {
          const at = describeWhen(entry.target.startUtc, entry.target.endUtc, zone, false, locale);
          return `${at.day}, ${at.time}`;
        })()
      : `any time on ${longDate(entry.target.date, locale)}`;
  const waiting = entry.status === 'WAITING' || entry.status === 'OFFERED';

  return (
    <Card className="mx-auto max-w-xl shadow-lg">
      <CardContent className="space-y-4 p-6 text-center">
        <Hourglass className="mx-auto h-8 w-8 text-muted-foreground" aria-hidden="true" />
        <h1 className="text-xl font-semibold">
          {waiting ? 'Leave the waitlist?' : 'You are not on this waitlist'}
        </h1>
        <p className="text-muted-foreground">
          {entry.title} with {entry.hostName}: {when}
        </p>
        <FormAlert message={leave.error ? formErrorMessage(leave.error) : undefined} />
        {waiting ? (
          <Button
            type="button"
            variant="destructive"
            disabled={leave.isPending}
            onClick={() => {
              leave.mutate();
            }}
          >
            {leave.isPending ? 'Leaving…' : 'Leave the waitlist'}
          </Button>
        ) : (
          <p role="status">
            {entry.status === 'CLAIMED' ? 'You booked a time from it.' : 'Nothing more to do.'}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
