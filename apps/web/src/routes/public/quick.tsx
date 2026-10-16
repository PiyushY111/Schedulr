import { useQuery } from '@tanstack/react-query';
import { CalendarX, LinkIcon } from 'lucide-react';
import * as React from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';

import type { PublicSnippetPage, SnippetSlotStatus } from '@scheduler/shared';
import { Button, Card, CardContent, CardHeader, Skeleton } from '@scheduler/ui';

import { usePreferredZone } from '../../components/time-zone-picker/index.ts';
import { publicSnippetQuery } from '../../features/booking/api/queries.ts';
import { BookingForm } from '../../features/booking/components/booking-form.tsx';
import { BookingSummaryCard } from '../../features/booking/components/booking-summary-card.tsx';
import { TimeZoneSelect } from '../../features/booking/components/time-zone-select.tsx';
import { usePreferredTimeFormat } from '../../features/booking/hooks/use-time-format.ts';
import { safeHttpUrl } from '../../features/booking/lib/calendar-links.ts';
import { browserLocale, dayHeading } from '../../features/booking/lib/format.ts';
import { ApiError } from '../../lib/api-client.ts';
import {
  formatSlotTime,
  fromIsoUtc,
  localDateOf,
  MINUTE_MS,
  parseZone,
  toIsoUtc,
} from '../../lib/time.ts';
import type { IanaZone } from '../../lib/time.ts';
import { useDocumentTitle } from '../../lib/use-document-title.ts';
import { useNoIndex } from '../../lib/use-no-index.ts';

import { LoadError } from './load-error.tsx';

/** Why the time cannot be booked here (the page offers the event's next free times instead). */
const FALLBACK_TITLE: Record<Exclude<SnippetSlotStatus, 'available'>, string> = {
  taken: 'This time was just taken',
  past: 'This time has passed',
  used: 'A time from this email was already booked',
  revoked: 'These times are no longer on offer',
};

const eventPath = (page: PublicSnippetPage) =>
  `/${encodeURIComponent(page.host.username)}/${encodeURIComponent(page.event.slug)}`;

/** Tampered, unknown or expired: nothing to book; an expired link still knows its event. */
function SnippetInvalid({ eventUrl }: { eventUrl: string | undefined }) {
  return (
    <div className="flex min-h-[60vh] items-center justify-center p-4">
      <Card className="w-full max-w-md text-center shadow-lg">
        <CardHeader className="space-y-3">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <LinkIcon className="h-6 w-6" aria-hidden="true" />
          </div>
          <h1 className="text-xl font-semibold">This link is no longer valid.</h1>
        </CardHeader>
        <CardContent className="space-y-3">
          {eventUrl === undefined ? (
            <p className="text-sm text-muted-foreground">
              Ask the person who sent it for new times.
            </p>
          ) : (
            <Button asChild>
              <a href={eventUrl}>See available times</a>
            </Button>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

/** The time cannot be booked here: the next free times of the same event, and all of them. */
function SnippetFallback({ page, zone }: { page: PublicSnippetPage; zone: IanaZone }) {
  const { snippet } = page;
  const locale = browserLocale();
  const [format] = usePreferredTimeFormat();
  const hour12 = format === '12';
  const status = snippet.status as Exclude<SnippetSlotStatus, 'available'>;
  const bookHref = (startUtc: string) =>
    `${eventPath(page)}/book?${new URLSearchParams({
      slot: startUtc,
      duration: String(snippet.slot.durationMin),
      tz: zone,
    }).toString()}`;
  return (
    <Card className="mx-auto max-w-xl shadow-lg">
      <CardHeader className="space-y-3">
        <div className="flex h-12 w-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <CalendarX className="h-6 w-6" aria-hidden="true" />
        </div>
        <p className="text-sm text-muted-foreground">{`${page.event.title} · ${page.host.name}`}</p>
        <h1 className="text-xl font-semibold">{`${FALLBACK_TITLE[status]}. Pick another time.`}</h1>
      </CardHeader>
      <CardContent className="space-y-4">
        {snippet.alternatives.length > 0 && (
          <ul aria-label="Other times" className="space-y-2">
            {snippet.alternatives.map((alternative) => (
              <li key={alternative.startUtc}>
                <Button asChild variant="outline" className="w-full justify-start">
                  <Link to={bookHref(alternative.startUtc)}>
                    {`${dayHeading(localDateOf(fromIsoUtc(alternative.startUtc), zone), locale)}, ${formatSlotTime(alternative.startUtc, zone, hour12, locale)}`}
                  </Link>
                </Button>
              </li>
            ))}
          </ul>
        )}
        <Link
          to={eventPath(page)}
          className="inline-block text-sm font-medium text-primary underline-offset-4 hover:underline"
        >
          See all times
        </Link>
      </CardContent>
    </Card>
  );
}

/** The chosen time, front and centre, and the details form: one click to confirm. */
function SnippetConfirm({
  page,
  token,
  zone,
  onZoneChange,
}: {
  page: PublicSnippetPage;
  token: string;
  zone: IanaZone;
  onZoneChange: (zone: string) => void;
}) {
  const { snippet, event, host } = page;
  const [params] = useSearchParams();
  const [format] = usePreferredTimeFormat();
  const hour12 = format === '12';
  const locale = browserLocale();
  // An alternative picked after "just taken" books the event normally (the form handles it).
  const [startUtc, setStartUtc] = React.useState(snippet.slot.startUtc);
  const endUtc = toIsoUtc(fromIsoUtc(startUtc) + snippet.slot.durationMin * MINUTE_MS);
  return (
    <Card className="shadow-lg">
      <CardContent className="grid gap-8 p-4 sm:p-6 md:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
        <div className="space-y-3">
          <BookingSummaryCard
            title={event.title}
            hostName={host.name}
            startUtc={startUtc}
            endUtc={endUtc}
            zone={zone}
            hour12={hour12}
            locale={locale}
            locationKinds={event.locationKinds}
          />
          <TimeZoneSelect
            zone={zone}
            fixed={event.timeZone.mode === 'FIXED'}
            onChange={onZoneChange}
          />
          <Link
            to={eventPath(page)}
            className="inline-block text-sm font-medium text-primary underline-offset-4 hover:underline"
          >
            See other times
          </Link>
        </div>
        <div className="space-y-4">
          <h2 className="text-lg font-semibold">Confirm with your details</h2>
          <BookingForm
            page={page}
            startUtc={startUtc}
            duration={snippet.slot.durationMin}
            zone={zone}
            hour12={hour12}
            locale={locale}
            hold={undefined}
            params={params}
            snippetToken={startUtc === snippet.slot.startUtc ? token : undefined}
            onSlotChange={setStartUtc}
          />
        </div>
      </CardContent>
    </Card>
  );
}

/** `/q/:token`: one time from a shared-availability email (Phase 11 M6). */
export function QuickRoute() {
  const { token = '' } = useParams<{ token: string }>();
  const query = useQuery(publicSnippetQuery(token));
  const [storedZone, setStoredZone] = usePreferredZone();
  useNoIndex();
  useDocumentTitle(query.data && `${query.data.event.title} · ${query.data.host.name}`);

  const { error } = query;
  if (
    error instanceof ApiError &&
    (error.code === 'SNIPPET_INVALID' || error.status === 404 || error.status === 410)
  ) {
    const eventUrl = (error.details as { eventUrl?: unknown } | undefined)?.eventUrl;
    return (
      <SnippetInvalid eventUrl={typeof eventUrl === 'string' ? safeHttpUrl(eventUrl) : undefined} />
    );
  }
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

  const page = query.data;
  const fixedZone = page.event.timeZone.mode === 'FIXED' ? page.event.timeZone.zone : undefined;
  const zone = parseZone(fixedZone ?? storedZone);
  if (page.snippet.status !== 'available') return <SnippetFallback page={page} zone={zone} />;
  return <SnippetConfirm page={page} token={token} zone={zone} onZoneChange={setStoredZone} />;
}
