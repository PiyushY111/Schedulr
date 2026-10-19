import { Skeleton } from '@scheduler/ui';

import { usePublicEvent } from '../../features/booking/api/use-public-event.ts';
import { BookStep } from '../../features/booking/components/book-step.tsx';
import { useBookingPaths } from '../../features/embed/embed-context.ts';
import { useDocumentTitle } from '../../lib/use-document-title.ts';
import { NotFound } from '../not-found.tsx';

import { LoadError } from './load-error.tsx';

/** `/:username/:eventSlug/book?slot=…`: the details form for the held time. */
export function BookRoute() {
  const { data, error, isPending, refetch, notFound } = usePublicEvent();
  const paths = useBookingPaths();
  useDocumentTitle(data && `Enter details · ${data.event.title}`);

  if (notFound) return <NotFound />;
  if (error) {
    return (
      <LoadError
        onRetry={() => {
          void refetch();
        }}
      />
    );
  }
  if (isPending)
    return (
      <div aria-busy="true">
        <span className="sr-only">Loading…</span>
        <Skeleton className="h-[32rem] w-full rounded-xl" />
      </div>
    );
  return <BookStep page={data} basePath={paths.event(data.host.username, data.event.slug)} />;
}
