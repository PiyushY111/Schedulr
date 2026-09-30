import { Navigate } from 'react-router-dom';

import type { PublicEventPage } from '@scheduler/shared';
import { Card, CardContent, Skeleton } from '@scheduler/ui';

import { usePreferredZone } from '../../components/time-zone-picker/index.ts';
import { usePublicEvent } from '../../features/booking/api/use-public-event.ts';
import { BookingForm } from '../../features/booking/components/booking-form.tsx';
import { BookingSummaryCard } from '../../features/booking/components/booking-summary-card.tsx';
import { HoldCountdown } from '../../features/booking/components/hold-countdown.tsx';
import { useBookingSearchParams } from '../../features/booking/hooks/use-booking-search-params.ts';
import { usePreferredTimeFormat } from '../../features/booking/hooks/use-time-format.ts';
import { browserLocale } from '../../features/booking/lib/format.ts';
import { recallHold } from '../../features/booking/lib/hold-store.ts';
import { fromIsoUtc, localDateOf, parseZone, toIsoUtc } from '../../lib/time.ts';
import { useDocumentTitle } from '../../lib/use-document-title.ts';
import { NotFound } from '../not-found.tsx';

import { LoadError } from './load-error.tsx';

const MS_PER_MINUTE = 60_000;

function BookStep({ page }: { page: PublicEventPage }) {
  const { host, event } = page;
  const locale = browserLocale();
  const { search, params, update } = useBookingSearchParams(event.durations);
  const [storedZone] = usePreferredZone();
  const [storedFormat] = usePreferredTimeFormat();
  const eventPath = `/${host.username}/${event.slug}`;

  if (search.slot === undefined) return <Navigate to={eventPath} replace />;
  const fixedZone = event.timeZone.mode === 'FIXED' ? event.timeZone.zone : undefined;
  const zone = parseZone(fixedZone ?? search.tz ?? storedZone);
  const duration = search.duration ?? event.defaultDuration;
  const hour12 = (search.fmt ?? storedFormat) === '12';
  const start = fromIsoUtc(search.slot);
  const endUtc = toIsoUtc(start + duration * MS_PER_MINUTE);
  const hold = recallHold(host.username, event.slug, search.slot);
  const back = new URLSearchParams(params);
  back.set('date', localDateOf(start, zone));

  return (
    <Card className="shadow-lg">
      <CardContent className="grid gap-8 p-4 sm:p-6 md:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
        <div className="space-y-3">
          <BookingSummaryCard
            title={event.title}
            hostName={host.name}
            startUtc={search.slot}
            endUtc={endUtc}
            zone={zone}
            hour12={hour12}
            locale={locale}
            locationKinds={event.locationKinds}
            changeHref={`${eventPath}?${back.toString()}`}
          />
          {hold && <HoldCountdown expiresAt={hold.expiresAt} />}
        </div>
        <div className="space-y-4">
          <h2 className="text-lg font-semibold">Enter details</h2>
          <BookingForm
            page={page}
            startUtc={search.slot}
            duration={duration}
            zone={zone}
            hour12={hour12}
            locale={locale}
            hold={hold}
            params={params}
            onSlotChange={(slot) => {
              update({ slot });
            }}
          />
        </div>
      </CardContent>
    </Card>
  );
}

/** `/:username/:eventSlug/book?slot=…`: the details form for the held time. */
export function BookRoute() {
  const { data, error, isPending, refetch, notFound } = usePublicEvent();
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
  if (isPending) return <Skeleton className="h-[32rem] w-full" />;
  return <BookStep page={data} />;
}
