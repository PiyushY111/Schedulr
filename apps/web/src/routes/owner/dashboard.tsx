import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ArrowRight, CalendarClock, Copy, ExternalLink, Layers } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type * as React from 'react';
import { Link } from 'react-router-dom';

import type { BookingListItem, Me } from '@scheduler/shared';
import { Button, Skeleton, toast } from '@scheduler/ui';

import { meQueryOptions } from '../../features/auth/api.ts';
import { QuickToggles } from '../../features/dashboard/components/quick-toggles.tsx';
import { TodayWidget } from '../../features/dashboard/components/today-widget.tsx';
import { eventTypesQueryOptions } from '../../features/event-types/api/event-types.ts';
import { TwoFactorNudge } from '../../features/two-factor/components/two-factor-nudge.tsx';
import { VacationCard } from '../../features/vacations/components/vacation-card.tsx';
import { apiClient } from '../../lib/api-client.ts';
import { now } from '../../lib/clock.ts';
import { addDays, localDateOf, parseZone } from '../../lib/time.ts';
import { useDocumentTitle } from '../../lib/use-document-title.ts';

const WEEK_DAYS = 7;

/** One page of bookings is enough to count a week; `more` means another page exists. */
const bookingCountQuery = (query: Record<string, string>) => ({
  queryKey: ['bookings', 'dashboard', query] as const,
  queryFn: async () => {
    const page = await apiClient.getWithMeta<BookingListItem[]>('/bookings', { query });
    return { count: page.data.length, more: Boolean(page.meta.nextCursor) };
  },
});

function greeting(me: Me): string {
  const hour = Number(
    new Intl.DateTimeFormat('en-GB', {
      hour: 'numeric',
      hourCycle: 'h23',
      timeZone: me.timeZone,
    }).format(now()),
  );
  const part = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  return `${part}, ${me.name.split(' ')[0] ?? me.name}`;
}

/** "Wednesday 14 October" in the owner's zone and locale. */
const todayLabel = (me: Me) =>
  new Intl.DateTimeFormat(me.locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: me.timeZone,
  }).format(now());

/** The public page address, as people see it: without the scheme. */
const bookingUrl = (me: Me) => `${window.location.origin}/${me.username}`;
const displayUrl = (me: Me) => bookingUrl(me).replace(/^https?:\/\//, '');

function BookingLinkPanel({ me }: { me: Me }) {
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(bookingUrl(me));
      toast.success('Booking link copied');
    } catch {
      toast.error('Could not copy the link. Select it from your profile page instead.');
    }
  };

  return (
    <section
      aria-labelledby="booking-link-title"
      className="app-sage-panel flex flex-col gap-4 rounded-2xl p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6"
    >
      <div className="min-w-0 space-y-1">
        <h2 id="booking-link-title" className="text-sm font-semibold">
          Your booking page
        </h2>
        <p className="truncate text-lg font-bold tracking-tight">{displayUrl(me)}</p>
        <p className="text-sm text-muted-foreground">
          {me.emailVerified
            ? 'Share it anywhere: people pick a time that suits you both.'
            : 'It goes live as soon as you verify your email.'}
        </p>
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
        <Button
          onClick={() => {
            void copyLink();
          }}
        >
          <Copy aria-hidden="true" />
          Copy booking link
        </Button>
        <Button asChild variant="outline" className="bg-card">
          <a href={`/${me.username}`} target="_blank" rel="noopener noreferrer">
            <ExternalLink aria-hidden="true" />
            View page
            <span className="sr-only">(opens in a new tab)</span>
          </a>
        </Button>
      </div>
    </section>
  );
}

interface GlanceRowProps {
  icon: LucideIcon;
  label: string;
  value: number | undefined;
  more?: boolean | undefined;
  hint: React.ReactNode;
  tone?: 'default' | 'attention';
  action?: React.ReactNode;
}

function GlanceRow({
  icon: Icon,
  label,
  value,
  more = false,
  hint,
  tone = 'default',
  action,
}: GlanceRowProps) {
  const attention = tone === 'attention';
  return (
    <li className="flex items-start gap-4 py-4 first:pt-0 last:pb-0">
      <span
        className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ${
          attention ? 'bg-destructive/10 text-destructive' : 'bg-accent text-primary'
        }`}
      >
        <Icon className="h-4 w-4" aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">{label}</p>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        {value === undefined ? (
          <Skeleton className="h-7 w-10" />
        ) : (
          <span className="text-2xl font-bold tabular-nums tracking-tight">
            {value}
            {more ? '+' : ''}
          </span>
        )}
        {action}
      </div>
    </li>
  );
}

function AtAGlance({ me }: { me: Me }) {
  const zone = parseZone(me.timeZone);
  const today = localDateOf(now(), zone);
  const week = useQuery(
    bookingCountQuery({ tab: 'upcoming', from: today, to: addDays(today, WEEK_DAYS - 1) }),
  );
  const attention = useQuery(bookingCountQuery({ tab: 'upcoming', needsAttention: 'true' }));
  const eventTypes = useQuery(eventTypesQueryOptions);
  const live = eventTypes.data?.filter((eventType) => eventType.active).length;
  const toReview = attention.data?.count ?? 0;

  return (
    <section aria-labelledby="glance-title" className="rounded-2xl border bg-card p-5 sm:p-6">
      <h2 id="glance-title" className="mb-4 text-base font-bold tracking-tight">
        At a glance
      </h2>
      <ul className="divide-y">
        <GlanceRow
          icon={CalendarClock}
          label="Next 7 days"
          value={week.data?.count}
          more={week.data?.more}
          hint="Upcoming bookings"
          action={
            <Link
              to="/app/bookings"
              className="flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
            >
              View all
              <ArrowRight className="h-3 w-3" aria-hidden="true" />
            </Link>
          }
        />
        <GlanceRow
          icon={Layers}
          label="Live event types"
          value={live}
          hint={
            eventTypes.data === undefined
              ? 'On your booking page'
              : `of ${String(eventTypes.data.length)} on your page`
          }
        />
        <GlanceRow
          icon={AlertTriangle}
          label="Needs attention"
          value={attention.data?.count}
          more={attention.data?.more}
          tone={toReview > 0 ? 'attention' : 'default'}
          hint={
            toReview > 0
              ? 'Changed in Google Calendar: decide whether to keep them.'
              : 'Nothing to review'
          }
          action={
            toReview > 0 && (
              <Button asChild size="sm" variant="outline">
                <Link to="/app/bookings?needsAttention=true">Review</Link>
              </Button>
            )
          }
        />
      </ul>
    </section>
  );
}

function DashboardSkeleton() {
  return (
    <div className="space-y-8" role="status" aria-label="Loading your dashboard">
      <div className="space-y-2">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-9 w-72" />
      </div>
      <Skeleton className="h-32 w-full rounded-2xl" />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <Skeleton className="h-80 w-full rounded-2xl" />
        <Skeleton className="h-80 w-full rounded-2xl" />
      </div>
    </div>
  );
}

export function Dashboard() {
  useDocumentTitle('Dashboard');
  const { data: me } = useQuery(meQueryOptions);
  if (!me) return <DashboardSkeleton />;

  return (
    <div className="space-y-8 lg:space-y-10">
      <header className="space-y-1">
        <p className="text-sm font-semibold text-muted-foreground">{todayLabel(me)}</p>
        <h1 className="text-[1.75rem] font-bold leading-tight tracking-tight sm:text-4xl">
          {greeting(me)}
        </h1>
        <p className="text-muted-foreground">Here is your day, and what needs you next.</p>
      </header>

      <TwoFactorNudge me={me} />

      <BookingLinkPanel me={me} />

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <TodayWidget me={me} />
        <div className="space-y-6">
          <AtAGlance me={me} />
          <QuickToggles me={me} />
          <VacationCard me={me} />
        </div>
      </div>
    </div>
  );
}
