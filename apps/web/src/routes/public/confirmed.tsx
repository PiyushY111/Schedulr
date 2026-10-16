import { CalendarDays, CheckCircle2, Globe, MapPin, User } from 'lucide-react';
import { useLocation, useParams } from 'react-router-dom';

import type { BookingLocationView } from '@scheduler/shared';
import { Card, CardContent } from '@scheduler/ui';

import { AddToCalendar } from '../../features/booking/components/add-to-calendar.tsx';
import { BookingSteps } from '../../features/booking/components/booking-steps.tsx';
import { usePreferredTimeFormat } from '../../features/booking/hooks/use-time-format.ts';
import { safeHttpUrl } from '../../features/booking/lib/calendar-links.ts';
import { loadConfirmation } from '../../features/booking/lib/confirmation-store.ts';
import { browserLocale, zoneWithOffset } from '../../features/booking/lib/format.ts';
import { describeWhen } from '../../features/booking/lib/when.ts';
import { isValidZone, parseZone } from '../../lib/time.ts';
import { useDocumentTitle } from '../../lib/use-document-title.ts';

function Place({ location }: { location: BookingLocationView }) {
  const href = safeHttpUrl(location.href);
  return (
    <span>
      {location.label}
      {location.text && location.text !== location.label && (
        <>
          {': '}
          {href ? (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary underline"
            >
              {location.text}
            </a>
          ) : (
            location.text
          )}
        </>
      )}
    </span>
  );
}

/** `/booking/:uid/confirmed`: shown after booking or rescheduling, from the create response. */
export function ConfirmedRoute() {
  const { uid = '' } = useParams<{ uid: string }>();
  const location = useLocation();
  const booked = loadConfirmation(uid, location.state as unknown);
  const [format] = usePreferredTimeFormat();
  const locale = browserLocale();
  const hour12 = booked?.hour12 ?? format === '12';
  useDocumentTitle('Booking confirmed');

  const heading = (
    <div className="flex flex-col items-center gap-3 text-center">
      {/* The page's one orchestrated moment: the confirmation lands. */}
      <span className="flex h-14 w-14 items-center justify-center rounded-full bg-success/10 text-success ring-8 ring-success/5 animate-in zoom-in-50 fade-in duration-500">
        <CheckCircle2 className="h-8 w-8" aria-hidden="true" />
      </span>
      <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
        {booked?.rescheduled ? 'Your booking was rescheduled' : 'You are scheduled'}
      </h1>
    </div>
  );

  // Opened without the booking's data (another tab, a shared link): nothing private to show.
  if (booked === undefined) {
    return (
      <div className="mx-auto w-full max-w-xl space-y-6">
        <BookingSteps stage="done" />
        <Card className="shadow-md">
          <CardContent className="space-y-3 p-6">
            {heading}
            <p className="text-center text-muted-foreground">
              Booking confirmed. Check your email for the details and the links to change it.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const { confirmation, hostName, hostZone } = booked;
  const zone = parseZone(confirmation.timeZone);
  const when = describeWhen(confirmation.startUtc, confirmation.endUtc, zone, hour12, locale);
  const hostWhen =
    hostZone !== null && hostZone !== confirmation.timeZone && isValidZone(hostZone)
      ? describeWhen(confirmation.startUtc, confirmation.endUtc, hostZone, hour12, locale)
      : undefined;
  const manage = safeHttpUrl(confirmation.manageUrl);

  return (
    <div className="mx-auto w-full max-w-xl space-y-6">
      <BookingSteps stage="done" />
      <Card className="shadow-md">
        <CardContent className="space-y-6 p-6 sm:p-8">
          {heading}
          <p className="text-center text-muted-foreground">
            A calendar invitation is on its way to your email.
          </p>
          <dl className="space-y-3 rounded-xl border bg-secondary/40 p-4 text-sm">
            <div>
              <dt className="sr-only">What</dt>
              <dd className="text-base font-semibold">{confirmation.title}</dd>
            </div>
            <div className="flex gap-2">
              <dt>
                <User className="h-4 w-4 text-muted-foreground" aria-label="Host" />
              </dt>
              <dd>{hostName}</dd>
            </div>
            <div className="flex gap-2">
              <dt>
                <CalendarDays className="h-4 w-4 text-muted-foreground" aria-label="When" />
              </dt>
              <dd>
                {when.day}, {when.time}
                <span className="block text-muted-foreground">{zoneWithOffset(zone)}</span>
              </dd>
            </div>
            {hostWhen && hostZone && (
              <div className="flex gap-2">
                <dt>
                  <Globe
                    className="h-4 w-4 text-muted-foreground"
                    aria-label={`${hostName}'s time`}
                  />
                </dt>
                <dd>
                  {hostWhen.day}, {hostWhen.time}
                  <span className="block text-muted-foreground">
                    {hostName}&apos;s time ({zoneWithOffset(parseZone(hostZone))})
                  </span>
                </dd>
              </div>
            )}
            <div className="flex gap-2">
              <dt>
                <MapPin className="h-4 w-4 text-muted-foreground" aria-label="Where" />
              </dt>
              <dd>
                <Place location={confirmation.location} />
              </dd>
            </div>
          </dl>
          <AddToCalendar booking={confirmation} />
          {manage && (
            <p className="text-sm">
              Need to make a change?{' '}
              <a
                href={manage}
                className="font-medium text-primary underline-offset-4 hover:underline"
              >
                Reschedule or cancel
              </a>
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
