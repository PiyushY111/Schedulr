import { Hourglass } from 'lucide-react';
import * as React from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import type { BotCheck, WaitlistJoined, WaitlistTargetInput } from '@scheduler/shared';
import { Button, Card, CardContent, Skeleton } from '@scheduler/ui';

import { FormAlert, TextField } from '../../components/form-field.tsx';
import { longDate } from '../../features/availability/lib/calendar.ts';
import { usePublicEvent } from '../../features/booking/api/use-public-event.ts';
import { HoneypotField } from '../../features/booking/components/honeypot-field.tsx';
import { TurnstileWidget } from '../../features/booking/components/turnstile-widget.tsx';
import { browserLocale, zoneWithOffset } from '../../features/booking/lib/format.ts';
import { describeWhen } from '../../features/booking/lib/when.ts';
import { useBookingPaths } from '../../features/embed/embed-context.ts';
import { useJoinWaitlist } from '../../features/waitlist/api.ts';
import { formErrorMessage, serverFieldErrors } from '../../lib/form-errors.ts';
import { isValidZone, parseZone, toIsoUtc, fromIsoUtc } from '../../lib/time.ts';
import { useDocumentTitle } from '../../lib/use-document-title.ts';
import { NotFound } from '../not-found.tsx';

import { LoadError } from './load-error.tsx';

const MS_PER_MINUTE = 60_000;

/** The target in the URL: `?slot=<instant>` or `?day=<date>`, with `tz` and `duration`. */
function targetOf(params: URLSearchParams): WaitlistTargetInput | null {
  const slot = params.get('slot');
  if (slot !== null && slot !== '') return { type: 'SLOT', startUtc: slot };
  const day = params.get('day');
  if (day !== null && /^\d{4}-\d{2}-\d{2}$/.test(day)) return { type: 'DAY', date: day };
  return null;
}

/**
 * `/:username/:eventSlug/waitlist?slot=…|day=…` (Phase 13 M6): join the waitlist of a full time
 * or day. The first one waiting gets a 30-minute claim link when a time frees up.
 */
export function WaitlistJoinRoute() {
  const { data, error, isPending, refetch, notFound } = usePublicEvent();
  const [params] = useSearchParams();
  const paths = useBookingPaths();
  const locale = browserLocale();
  const honeypot = React.useRef<HTMLInputElement>(null);
  const [name, setName] = React.useState('');
  const [email, setEmail] = React.useState('');
  const [turnstileToken, setTurnstileToken] = React.useState<string | null>(null);
  const [joined, setJoined] = React.useState<WaitlistJoined>();
  const join = useJoinWaitlist(data?.host.username ?? '', data?.event.slug ?? '');
  useDocumentTitle(data && `Waitlist · ${data.event.title}`);

  if (notFound) return <NotFound />;
  if (error) return <LoadError onRetry={() => void refetch()} />;
  if (isPending) return <Skeleton className="mx-auto h-80 w-full max-w-xl rounded-xl" />;

  const target = targetOf(params);
  const tz = params.get('tz') ?? '';
  const zone = parseZone(isValidZone(tz) ? tz : Intl.DateTimeFormat().resolvedOptions().timeZone);
  const duration = Number(params.get('duration') ?? data.event.defaultDuration);
  const back = paths.event(data.host.username, data.event.slug);
  if (!data.event.waitlist || target === null || !data.event.durations.includes(duration))
    return <NotFound />;

  const when =
    target.type === 'SLOT'
      ? (() => {
          const end = toIsoUtc(fromIsoUtc(target.startUtc) + duration * MS_PER_MINUTE);
          const at = describeWhen(target.startUtc, end, zone, false, locale);
          return `${at.day}, ${at.time}`;
        })()
      : `Any time on ${longDate(target.date, locale)}`;
  const botCheck = data.botCheck ?? null;
  const fieldErrors = join.error ? serverFieldErrors(join.error) : {};

  const submit = (event: React.SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    const website = honeypot.current?.value ?? '';
    const bot: BotCheck | undefined =
      botCheck === null
        ? undefined
        : {
            formToken: botCheck.formToken,
            ...(turnstileToken === null ? {} : { turnstileToken }),
            ...(website === '' ? {} : { website }),
          };
    join.mutate(
      { body: { target, durationMin: duration, timeZone: zone, name, email }, bot },
      { onSuccess: setJoined },
    );
  };

  return (
    <Card className="mx-auto max-w-xl shadow-lg">
      <CardContent className="space-y-5 p-6">
        <div className="space-y-1 text-center">
          <Hourglass className="mx-auto h-8 w-8 text-muted-foreground" aria-hidden="true" />
          <h1 className="text-xl font-semibold">
            {joined === undefined ? 'Join the waitlist' : 'You are on the waitlist'}
          </h1>
          <p className="text-muted-foreground">
            {data.event.title} with {data.host.name}
          </p>
          <p className="font-medium">{when}</p>
          <p className="text-xs text-muted-foreground">{zoneWithOffset(zone)}</p>
        </div>
        {joined === undefined ? (
          <form noValidate className="relative space-y-4" onSubmit={submit}>
            <p className="text-sm text-muted-foreground">
              If a time frees up, the first person waiting gets an email with 30 minutes to claim
              it, then the next.
            </p>
            <FormAlert
              message={
                join.error && Object.keys(fieldErrors).length === 0
                  ? formErrorMessage(join.error)
                  : undefined
              }
            />
            <TextField
              id="waitlist-name"
              label="Name"
              autoComplete="name"
              required
              value={name}
              error={fieldErrors.name}
              onChange={(change) => {
                setName(change.target.value);
              }}
            />
            <TextField
              id="waitlist-email"
              label="Email"
              type="email"
              autoComplete="email"
              required
              value={email}
              error={fieldErrors.email}
              onChange={(change) => {
                setEmail(change.target.value);
              }}
            />
            {botCheck !== null && <HoneypotField ref={honeypot} />}
            {botCheck?.turnstileSiteKey && (
              <TurnstileWidget
                siteKey={botCheck.turnstileSiteKey}
                cData={data.event.slug}
                resetKey={0}
                onToken={setTurnstileToken}
              />
            )}
            <Button
              type="submit"
              className="w-full"
              disabled={
                join.isPending || (Boolean(botCheck?.turnstileSiteKey) && turnstileToken === null)
              }
            >
              {join.isPending ? 'Joining…' : 'Join the waitlist'}
            </Button>
          </form>
        ) : (
          <div role="status" className="space-y-3 text-center">
            <p>
              {joined.ahead === 0
                ? 'You are first in line.'
                : `You are number ${String(joined.position)}: ${String(joined.ahead)} ${joined.ahead === 1 ? 'person is' : 'people are'} ahead of you.`}
            </p>
            <p className="text-sm text-muted-foreground">
              We sent you an email with a link to leave the waitlist.
            </p>
          </div>
        )}
        <p className="text-center text-sm">
          <Link to={back} className="font-medium text-primary underline-offset-4 hover:underline">
            Back to the times
          </Link>
        </p>
      </CardContent>
    </Card>
  );
}
