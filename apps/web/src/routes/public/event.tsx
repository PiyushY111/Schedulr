import { Skeleton } from '@scheduler/ui';

import { usePublicEvent } from '../../features/booking/api/use-public-event.ts';
import { BookingPage } from '../../features/booking/components/booking-page.tsx';
import { useDocumentTitle } from '../../lib/use-document-title.ts';
import { NotFound } from '../not-found.tsx';

import { LoadError } from './load-error.tsx';

/** `/:username/:eventSlug`: date and time selection. */
export function EventRoute() {
  const { data, error, isPending, refetch, notFound } = usePublicEvent();
  useDocumentTitle(data && `${data.event.title} · ${data.host.name}`);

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
  return <BookingPage page={data} />;
}
