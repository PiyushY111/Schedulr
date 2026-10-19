import { useQuery } from '@tanstack/react-query';
import { Hourglass, LinkIcon } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';

import type { WaitlistStatus } from '@scheduler/shared';
import { Card, CardContent, Skeleton } from '@scheduler/ui';

import { publicEventQuery } from '../../features/booking/api/queries.ts';
import { BookingForm } from '../../features/booking/components/booking-form.tsx';
import { usePreferredTimeFormat } from '../../features/booking/hooks/use-time-format.ts';
import { browserLocale, zoneWithOffset } from '../../features/booking/lib/format.ts';
import { describeWhen } from '../../features/booking/lib/when.ts';
import { waitlistOfferQuery } from '../../features/waitlist/api.ts';
import { ApiError } from '../../lib/api-client.ts';
import { fromIsoUtc, parseZone } from '../../lib/time.ts';
import { useDocumentTitle } from '../../lib/use-document-title.ts';
import { useSecondsUntil } from '../../lib/use-seconds-until.ts';

import { LoadError } from './load-error.tsx';

const iconClass = 'mx-auto h-8 w-8 text-muted-foreground';

function Panel({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <Card className="mx-auto max-w-xl shadow-lg">
      <CardContent className="space-y-4 p-6 text-center">
        <LinkIcon className={iconClass} aria-hidden="true" />
        <h1 className="text-xl font-semibold">{title}</h1>
        {children}
      </CardContent>
    </Card>
  );
}

/** `OFFERED` here: the countdown just reached zero. */
const ENDED: Record<WaitlistStatus, string> = {
  OFFERED: 'This offer has run out',
  CLAIMED: 'This time is already booked for you',
  EXPIRED: 'This offer has run out',
  LEFT: 'You left this waitlist',
  WAITING: 'This offer has run out',
};

const countdown = (seconds: number) =>
  `${String(Math.floor(seconds / 60))}:${String(seconds % 60).padStart(2, '0')}`;

/**
 * `/w/:token` (Phase 13 M6): a waitlist offer. Opening it changes nothing; the form books the
 * held time with the claim token, within the 30-minute window.
 */
export function WaitlistClaimRoute() {
  const { token = '' } = useParams<{ token: string }>();
  const offer = useQuery(waitlistOfferQuery(token));
  const view = offer.data;
  const page = useQuery({
    ...publicEventQuery(view?.username ?? '', view?.eventSlug ?? ''),
    enabled: view?.status === 'OFFERED',
  });
  const [format] = usePreferredTimeFormat();
  const locale = browserLocale();
  const seconds = useSecondsUntil(
    view?.expiresAt === null || view?.expiresAt === undefined
      ? undefined
      : fromIsoUtc(view.expiresAt),
  );
  useDocumentTitle('Claim your time');

  const status = offer.error instanceof ApiError ? offer.error.status : null;
  if (offer.isPending) return <Skeleton className="mx-auto h-80 w-full max-w-xl rounded-xl" />;
  if (status === 404) {
    return (
      <Panel title="This link is no longer valid">
        <p className="text-muted-foreground">It may have been used already.</p>
      </Panel>
    );
  }
  if (offer.isError || view === undefined)
    return <LoadError onRetry={() => void offer.refetch()} />;
  const rebook = `/${view.username}/${view.eventSlug}`;
  if (view.status !== 'OFFERED' || view.slot === null || seconds === 0) {
    return (
      <Panel title={ENDED[view.status]}>
        <Link to={rebook} className="font-medium text-primary underline-offset-4 hover:underline">
          See other times
        </Link>
      </Panel>
    );
  }
  if (page.isError) return <LoadError onRetry={() => void page.refetch()} />;
  if (page.data === undefined)
    return <Skeleton className="mx-auto h-80 w-full max-w-xl rounded-xl" />;

  const zone = parseZone(view.timeZone);
  const hour12 = format === '12';
  const when = describeWhen(view.slot.startUtc, view.slot.endUtc, zone, hour12, locale);
  const prefill = new URLSearchParams({ name: view.name, email: view.email });

  return (
    <Card className="mx-auto max-w-xl shadow-lg">
      <CardContent className="space-y-5 p-6">
        <div className="space-y-1 text-center">
          <Hourglass className={iconClass} aria-hidden="true" />
          <h1 className="text-xl font-semibold">A time opened up</h1>
          <p className="text-muted-foreground">
            {page.data.event.title} with {page.data.host.name}
          </p>
          <p className="font-medium">
            {when.day}, {when.time}
          </p>
          <p className="text-xs text-muted-foreground">{zoneWithOffset(zone)}</p>
          <p role="timer" aria-live="off" className="text-sm">
            Held for you for {countdown(seconds)} more.
          </p>
        </div>
        <BookingForm
          page={page.data}
          startUtc={view.slot.startUtc}
          duration={view.durationMin}
          zone={zone}
          hour12={hour12}
          locale={locale}
          hold={undefined}
          params={prefill}
          waitlistToken={token}
          onSlotChange={() => undefined}
        />
      </CardContent>
    </Card>
  );
}
