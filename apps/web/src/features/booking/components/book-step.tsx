import { Navigate } from 'react-router-dom';

import type { PublicEventPage } from '@scheduler/shared';
import { Card, CardContent } from '@scheduler/ui';

import { usePreferredZone } from '../../../components/time-zone-picker/index.ts';
import { fromIsoUtc, localDateOf, parseZone, toIsoUtc } from '../../../lib/time.ts';
import { useBookingSearchParams } from '../hooks/use-booking-search-params.ts';
import { usePreferredTimeFormat } from '../hooks/use-time-format.ts';
import { browserLocale } from '../lib/format.ts';
import { recallHold } from '../lib/hold-store.ts';

import { BookingForm } from './booking-form.tsx';
import { BookingSteps } from './booking-steps.tsx';
import { BookingSummaryCard } from './booking-summary-card.tsx';
import { HoldCountdown } from './hold-countdown.tsx';

const MS_PER_MINUTE = 60_000;

interface BookStepProps {
  page: PublicEventPage;
  /** The calendar step this form came from (`/jane/intro` or `/l/<token>`). */
  basePath: string;
  /** Phase 11 M2: booking through a single-use link (no soft hold). */
  linkToken?: string | undefined;
}

/** The details form for the chosen time (`…/book?slot=…`). */
export function BookStep({ page, basePath, linkToken }: BookStepProps) {
  const { host, event } = page;
  const locale = browserLocale();
  const { search, params, update } = useBookingSearchParams(event.durations);
  const [storedZone] = usePreferredZone();
  const [storedFormat] = usePreferredTimeFormat();

  if (search.slot === undefined) return <Navigate to={basePath} replace />;
  const fixedZone = event.timeZone.mode === 'FIXED' ? event.timeZone.zone : undefined;
  const zone = parseZone(fixedZone ?? search.tz ?? storedZone);
  const duration = search.duration ?? event.defaultDuration;
  const hour12 = (search.fmt ?? storedFormat) === '12';
  const start = fromIsoUtc(search.slot);
  const endUtc = toIsoUtc(start + duration * MS_PER_MINUTE);
  const hold =
    linkToken === undefined ? recallHold(host.username, event.slug, search.slot) : undefined;
  const back = new URLSearchParams(params);
  back.set('date', localDateOf(start, zone));

  return (
    <div className="space-y-6">
      <BookingSteps stage="details" />
      <Card className="overflow-hidden shadow-sm">
        <CardContent className="grid p-0 md:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
          <div className="space-y-3 app-sage-panel border-b p-5 sm:p-6 md:border-r md:border-b-0">
            <BookingSummaryCard
              title={event.title}
              hostName={host.name}
              startUtc={search.slot}
              endUtc={endUtc}
              zone={zone}
              hour12={hour12}
              locale={locale}
              locationKinds={event.locationKinds}
              changeHref={`${basePath}?${back.toString()}`}
            />
            {hold && <HoldCountdown expiresAt={hold.expiresAt} />}
          </div>
          <div className="space-y-4 p-5 sm:p-6">
            <h2 className="text-xl font-bold tracking-tight">Enter details</h2>
            <BookingForm
              page={page}
              startUtc={search.slot}
              duration={duration}
              zone={zone}
              hour12={hour12}
              locale={locale}
              hold={hold}
              params={params}
              linkToken={linkToken}
              onSlotChange={(slot) => {
                update({ slot });
              }}
            />
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
