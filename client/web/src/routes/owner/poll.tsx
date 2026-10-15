import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';

import { Alert, Badge, Skeleton } from '@scheduler/ui';

import { meQueryOptions } from '../../features/auth/api.ts';
import { browserLocale } from '../../features/booking/lib/format.ts';
import { pollQuery } from '../../features/polls/api/polls.ts';
import { PollResults } from '../../features/polls/components/poll-results.tsx';
import { closesIn } from '../../features/polls/poll-time.ts';
import { now } from '../../lib/clock.ts';
import { formErrorMessage } from '../../lib/form-errors.ts';
import { detectBrowserZone, fromIsoUtc, parseZone } from '../../lib/time.ts';
import { useDocumentTitle } from '../../lib/use-document-title.ts';

const STATUS: Record<string, string> = {
  OPEN: 'Open',
  CLOSED: 'Closed',
  FINALIZED: 'Time chosen',
  CANCELLED: 'Cancelled',
};

/** `/app/polls/:id` (Phase 11 M5): results, live availability, finalize. */
export function PollPage() {
  const { id = '' } = useParams<{ id: string }>();
  const poll = useQuery(pollQuery(id));
  const { data: me } = useQuery(meQueryOptions);
  useDocumentTitle(poll.data?.title);
  const zone = parseZone(me?.timeZone ?? detectBrowserZone());
  const hour12 = me?.timeFormat === 'H12';

  if (poll.isPending) return <Skeleton className="h-96 w-full" />;
  if (poll.isError) return <Alert variant="destructive">{formErrorMessage(poll.error)}</Alert>;
  const data = poll.data;
  // Closed, and every time on offer has passed: nothing left to choose.
  const expired =
    data.status === 'CLOSED' && data.options.every((option) => fromIsoUtc(option.startUtc) < now());

  return (
    <div className="space-y-6">
      <Link
        to="/app/links"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        Links and polls
      </Link>
      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-semibold tracking-tight">{data.title}</h1>
          <Badge variant={data.status === 'OPEN' ? 'default' : 'secondary'}>
            {expired ? 'Expired' : (STATUS[data.status] ?? data.status)}
          </Badge>
        </div>
        <p className="text-sm text-muted-foreground">
          {`${String(data.votedCount)} of ${String(data.voterCount)} voted · ${String(data.durationMin)} min · ${data.status === 'OPEN' ? closesIn(data.deadline, now()) : 'voting closed'}`}
        </p>
      </header>
      <PollResults poll={data} zone={zone} hour12={hour12} locale={browserLocale()} />
    </div>
  );
}
