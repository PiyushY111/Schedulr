import { useQuery } from '@tanstack/react-query';
import { CalendarX2 } from 'lucide-react';
import { useParams } from 'react-router-dom';

import { Card, CardContent, CardHeader, Skeleton } from '@scheduler/ui';

import { publicPollQuery } from '../../features/polls/api/polls.ts';
import { PollPage } from '../../features/polls/components/poll-page.tsx';
import { ApiError } from '../../lib/api-client.ts';
import { useDocumentTitle } from '../../lib/use-document-title.ts';
import { useNoIndex } from '../../lib/use-no-index.ts';
import { NotFound } from '../not-found.tsx';

import { LoadError } from './load-error.tsx';

const GONE = new Set(['POLL_CLOSED', 'POLL_FINALIZED']);

function PollGone({ message }: { message: string }) {
  return (
    <div className="flex min-h-[60vh] items-center justify-center p-4">
      <Card className="w-full max-w-md text-center shadow-lg">
        <CardHeader className="space-y-3">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <CalendarX2 className="h-6 w-6" aria-hidden="true" />
          </div>
          <h1 className="text-xl font-semibold">{`${message}.`}</h1>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">Ask the organiser if you need a new link.</p>
        </CardContent>
      </Card>
    </div>
  );
}

/** `/p/:token` (vote) and `/p/:token/v/:editToken` (change my answers), Phase 11 M4. */
export function PollRoute() {
  const { token = '', editToken } = useParams<{ token: string; editToken: string }>();
  const query = useQuery(publicPollQuery(token));
  useNoIndex();
  useDocumentTitle(query.data && `${query.data.title} · ${query.data.hostName}`);

  const { error } = query;
  if (error instanceof ApiError && error.status === 404) return <NotFound />;
  if (error instanceof ApiError && GONE.has(error.code))
    return <PollGone message={error.message} />;
  if (error) {
    return (
      <LoadError
        onRetry={() => {
          void query.refetch();
        }}
      />
    );
  }
  if (query.isPending)
    return (
      <div aria-busy="true">
        <span className="sr-only">Loading…</span>
        <Skeleton className="h-[32rem] w-full rounded-xl" />
      </div>
    );
  return <PollPage token={token} poll={query.data} editToken={editToken} />;
}
