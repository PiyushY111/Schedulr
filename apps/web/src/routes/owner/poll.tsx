import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';

import { Alert, Badge, Skeleton } from '@scheduler/ui';

import { PageHeader } from '../../components/page-header.tsx';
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

  if (poll.isPending) {
    return (
      <div role="status" aria-label="Loading poll">
        <Skeleton className="h-96 w-full rounded-xl" />
      </div>
    );
  }
  if (poll.isError) return <Alert variant="destructive">{formErrorMessage(poll.error)}</Alert>;
  const data = poll.data;
  // Closed, and every time on offer has passed: nothing left to choose.
  const expired =
    data.status === 'CLOSED' && data.options.every((option) => fromIsoUtc(option.startUtc) < now());

  return (
    <div>
      <PageHeader
        kicker={
          <Link
            to="/app/links"
            className="inline-flex items-center gap-1 rounded-sm hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Links and polls
          </Link>
        }
        title={data.title}
        description={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Badge variant={data.status === 'OPEN' ? 'default' : 'secondary'}>
              {expired ? 'Expired' : (STATUS[data.status] ?? data.status)}
            </Badge>
            {`${String(data.votedCount)} of ${String(data.voterCount)} voted · ${String(data.durationMin)} min · ${data.status === 'OPEN' ? closesIn(data.deadline, now()) : 'voting closed'}`}
          </span>
        }
      />
      <PollResults poll={data} zone={zone} hour12={hour12} locale={browserLocale()} />
    </div>
  );
}
