import { useQuery } from '@tanstack/react-query';
import { LinkIcon } from 'lucide-react';
import * as React from 'react';
import { useParams } from 'react-router-dom';

import type { PublicLinkPage } from '@scheduler/shared';
import { Card, CardContent, CardHeader, Skeleton } from '@scheduler/ui';

import { publicLinkQuery } from '../../features/booking/api/queries.ts';
import { BookStep } from '../../features/booking/components/book-step.tsx';
import { BookingPage } from '../../features/booking/components/booking-page.tsx';
import { ApiError } from '../../lib/api-client.ts';
import { useDocumentTitle } from '../../lib/use-document-title.ts';
import { NotFound } from '../not-found.tsx';

import { LoadError } from './load-error.tsx';

/** 410 codes of a link that can no longer book (Phase 11 M2). */
const GONE = new Set(['LINK_USED', 'LINK_EXPIRED', 'LINK_REVOKED']);

/** A private link must stay out of search results while it is open. */
function useNoIndex() {
  React.useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex, nofollow';
    document.head.appendChild(meta);
    return () => {
      meta.remove();
    };
  }, []);
}

function LinkGone({ message }: { message: string }) {
  return (
    <div className="flex min-h-[60vh] items-center justify-center p-4">
      <Card className="w-full max-w-md text-center shadow-lg">
        <CardHeader className="space-y-3">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <LinkIcon className="h-6 w-6" aria-hidden="true" />
          </div>
          <h1 className="text-xl font-semibold">{`${message}.`}</h1>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">
            Ask the person who sent it for a new link.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}

/** Loads the link page; renders the error states, or `children` with the page. */
function WithLinkPage({
  children,
  title,
}: {
  children: (page: PublicLinkPage, token: string) => React.ReactNode;
  title: (page: PublicLinkPage) => string;
}) {
  const { token = '' } = useParams<{ token: string }>();
  const query = useQuery(publicLinkQuery(token));
  useNoIndex();
  useDocumentTitle(query.data && title(query.data));

  const { error } = query;
  if (error instanceof ApiError && error.status === 404) return <NotFound />;
  if (error instanceof ApiError && GONE.has(error.code))
    return <LinkGone message={error.message} />;
  if (error) {
    return (
      <LoadError
        onRetry={() => {
          void query.refetch();
        }}
      />
    );
  }
  if (query.isPending) return <Skeleton className="h-[32rem] w-full" />;
  return <>{children(query.data, token)}</>;
}

/** `/l/:token`: the event's calendar through a single-use link. */
export function LinkRoute() {
  return (
    <WithLinkPage title={(page) => `${page.event.title} · ${page.host.name}`}>
      {(page, token) => (
        <BookingPage
          page={page}
          link={{ token, label: page.link.label, dateFrom: page.link.dateFrom }}
        />
      )}
    </WithLinkPage>
  );
}

/** `/l/:token/book?slot=…`: the details form, booking through the link. */
export function LinkBookRoute() {
  return (
    <WithLinkPage title={(page) => `Enter details · ${page.event.title}`}>
      {(page, token) => (
        <BookStep page={page} basePath={`/l/${encodeURIComponent(token)}`} linkToken={token} />
      )}
    </WithLinkPage>
  );
}
