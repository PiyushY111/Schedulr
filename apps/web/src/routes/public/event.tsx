import { Navigate, useLocation } from 'react-router-dom';

import { Skeleton } from '@scheduler/ui';

import { usePublicEvent } from '../../features/booking/api/use-public-event.ts';
import { BookingPage } from '../../features/booking/components/booking-page.tsx';
import { useEmbed } from '../../features/embed/embed-context.ts';
import { useDocumentTitle } from '../../lib/use-document-title.ts';
import { NotFound } from '../not-found.tsx';

import { LoadError } from './load-error.tsx';

/** Phase 12 M4: `?embed=1` on a booking link opens its embed page, keeping the other params. */
function embedTarget(pathname: string, search: string, embedded: boolean): string | null {
  const params = new URLSearchParams(search);
  if (embedded || params.get('embed') !== '1') return null;
  params.delete('embed');
  const query = params.toString();
  return `/embed${pathname}${query === '' ? '' : `?${query}`}`;
}

/** `/:username/:eventSlug`: date and time selection. */
export function EventRoute() {
  const { data, error, isPending, refetch, notFound } = usePublicEvent();
  const { pathname, search } = useLocation();
  const toEmbed = embedTarget(pathname, search, useEmbed() !== null);
  useDocumentTitle(data && `${data.event.title} · ${data.host.name}`);

  if (toEmbed !== null) return <Navigate to={toEmbed} replace />;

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
