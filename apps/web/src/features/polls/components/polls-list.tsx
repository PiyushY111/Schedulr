import { useQuery } from '@tanstack/react-query';
import { Vote } from 'lucide-react';
import * as React from 'react';
import { Link } from 'react-router-dom';

import { POLL_STATUSES } from '@scheduler/shared';
import type { PollStatus, PollSummary } from '@scheduler/shared';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Alert,
  Badge,
  Button,
  Skeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  toast,
} from '@scheduler/ui';

import { EmptyState } from '../../../components/page-header.tsx';
import { now } from '../../../lib/clock.ts';
import { formErrorMessage } from '../../../lib/form-errors.ts';
import { detectBrowserZone, fromIsoUtc, localDateOf, parseZone } from '../../../lib/time.ts';
import { longDate } from '../../availability/lib/calendar.ts';
import { browserLocale } from '../../booking/lib/format.ts';
import { fetchPollUrl, pollsQuery, useCancelPoll } from '../api/polls.ts';
import { closesIn } from '../poll-time.ts';

const STATUS_LABELS: Record<PollStatus, string> = {
  OPEN: 'Open',
  CLOSED: 'Closed',
  FINALIZED: 'Time chosen',
  CANCELLED: 'Cancelled',
};

const dateOf = (iso: string) =>
  longDate(localDateOf(fromIsoUtc(iso), parseZone(detectBrowserZone())), browserLocale());

function PollRow({ poll }: { poll: PollSummary }) {
  const cancel = useCancelPoll();
  const [confirming, setConfirming] = React.useState(false);

  const copy = async () => {
    try {
      const { url } = await fetchPollUrl(poll.id);
      try {
        await navigator.clipboard.writeText(url);
        toast.success('Poll link copied');
      } catch {
        toast.info(`Copy this link: ${url}`, { duration: 15_000 });
      }
    } catch (error) {
      toast.error(formErrorMessage(error));
    }
  };

  return (
    <li className="flex flex-col gap-3 rounded-xl border bg-card p-4 sm:flex-row sm:items-center sm:p-5">
      <div className="min-w-0 flex-1 space-y-1">
        <Link
          to={`/app/polls/${encodeURIComponent(poll.id)}`}
          className="block truncate font-bold hover:underline focus-visible:underline"
        >
          {poll.title}
        </Link>
        <p className="text-sm text-muted-foreground">
          {`${String(poll.optionCount)} times · ${String(poll.votedCount)} of ${String(poll.voterCount)} voted · ${poll.status === 'OPEN' ? `${closesIn(poll.deadline, now())} (${dateOf(poll.deadline)})` : `closed ${dateOf(poll.deadline)}`}`}
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Badge variant={poll.status === 'OPEN' ? 'default' : 'secondary'}>
          {STATUS_LABELS[poll.status]}
        </Badge>
        <Button
          variant="outline"
          size="sm"
          aria-label={`Copy link to ${poll.title}`}
          onClick={() => void copy()}
        >
          <span aria-hidden="true">Copy link</span>
        </Button>
        {poll.status === 'OPEN' && (
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Cancel ${poll.title}`}
            onClick={() => {
              setConfirming(true);
            }}
          >
            <span aria-hidden="true">Cancel</span>
          </Button>
        )}
      </div>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancel this poll?</AlertDialogTitle>
            <AlertDialogDescription>
              Voting stops, held times are freed, and everyone on the poll gets an email.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                cancel.mutate(poll.id, {
                  onSuccess: () => toast.success('Poll cancelled'),
                  onError: (error) => {
                    toast.error(formErrorMessage(error));
                  },
                });
              }}
            >
              Cancel poll
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </li>
  );
}

const EMPTY: Record<PollStatus, string> = {
  OPEN: 'No open polls. Create one to find a time that suits a group.',
  CLOSED: 'No closed polls waiting for a time.',
  FINALIZED: 'No finalized polls yet.',
  CANCELLED: 'No cancelled polls.',
};

function PollsOfStatus({ status }: { status: PollStatus }) {
  const list = useQuery(pollsQuery(status));
  if (list.isPending) {
    return (
      <div role="status" aria-label="Loading polls">
        <Skeleton className="h-24 w-full rounded-xl" />
      </div>
    );
  }
  if (list.isError) return <Alert variant="destructive">{formErrorMessage(list.error)}</Alert>;
  if (list.data.length === 0) return <EmptyState icon={<Vote />} title={EMPTY[status]} />;
  return (
    <ul aria-label="Polls" className="space-y-3">
      {list.data.map((poll) => (
        <PollRow key={poll.id} poll={poll} />
      ))}
    </ul>
  );
}

/** The owner's polls by status (Phase 11 M5 tabs), newest first; each opens its results. */
export function PollsList() {
  const [status, setStatus] = React.useState<PollStatus>('OPEN');
  return (
    <Tabs
      value={status}
      onValueChange={(next) => {
        setStatus(next as PollStatus);
      }}
    >
      <TabsList aria-label="Poll status">
        {POLL_STATUSES.map((value) => (
          <TabsTrigger key={value} value={value}>
            {STATUS_LABELS[value]}
          </TabsTrigger>
        ))}
      </TabsList>
      {POLL_STATUSES.map((value) => (
        <TabsContent key={value} value={value} className="mt-5">
          {value === status && <PollsOfStatus status={value} />}
        </TabsContent>
      ))}
    </Tabs>
  );
}
