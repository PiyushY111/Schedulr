import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, CalendarClock, Copy, Layers } from 'lucide-react';
import { Link } from 'react-router-dom';

import type { BookingListItem, Me } from '@scheduler/shared';
import { AnimatedCounter, BentoCard, BentoGrid, Button, Skeleton, toast } from '@scheduler/ui';

import { meQueryOptions } from '../../features/auth/api.ts';
import { QuickToggles } from '../../features/dashboard/components/quick-toggles.tsx';
import { TodayWidget } from '../../features/dashboard/components/today-widget.tsx';
import { eventTypesQueryOptions } from '../../features/event-types/api/event-types.ts';
import { VacationCard } from '../../features/vacations/components/vacation-card.tsx';
import { apiClient } from '../../lib/api-client.ts';
import { now } from '../../lib/clock.ts';
import { addDays, localDateOf, parseZone } from '../../lib/time.ts';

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
  return `${part}, ${me.name.split(' ')[0] ?? me.name}.`;
}

function Count({ value, more = false }: { value: number | undefined; more?: boolean | undefined }) {
  if (value === undefined) return <Skeleton className="h-9 w-16" />;
  return (
    <AnimatedCounter
      value={value}
      suffix={more ? '+' : undefined}
      gooey={false}
      className="text-3xl font-bold tracking-tight"
    />
  );
}

function Stats({ me }: { me: Me }) {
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
    <BentoGrid>
      <BentoCard title="Next 7 days" icon={<CalendarClock />} description="Upcoming bookings">
        <Count value={week.data?.count} more={week.data?.more} />
      </BentoCard>
      <BentoCard
        title="Live event types"
        icon={<Layers />}
        description={eventTypes.data && `of ${String(eventTypes.data.length)} on your page`}
      >
        <Count value={live} />
      </BentoCard>
      <BentoCard
        title="Needs attention"
        icon={<AlertTriangle />}
        tone={toReview > 0 ? 'attention' : 'default'}
        description={
          toReview > 0
            ? 'Changed in Google Calendar: decide whether to keep them.'
            : 'Nothing to review'
        }
      >
        <div className="flex items-center justify-between gap-3">
          <Count value={attention.data?.count} more={attention.data?.more} />
          {toReview > 0 && (
            <Button asChild size="sm" variant="outline">
              <Link to="/app/bookings?needsAttention=true">Review</Link>
            </Button>
          )}
        </div>
      </BentoCard>
    </BentoGrid>
  );
}

export function Dashboard() {
  const { data: me } = useQuery(meQueryOptions);

  const copyLink = async () => {
    if (!me) return;
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/${me.username}`);
      toast.success('Booking link copied');
    } catch {
      toast.error('Could not copy the link. Select it from your profile page instead.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Dashboard</h1>
          <p className="mt-1 text-muted-foreground">
            {me ? greeting(me) : ' '} Here is what is coming up.
          </p>
        </div>
        {me && (
          <Button
            variant="outline"
            onClick={() => {
              void copyLink();
            }}
          >
            <Copy aria-hidden="true" />
            Copy booking link
          </Button>
        )}
      </div>

      {me && <Stats me={me} />}

      {me && (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <TodayWidget me={me} />
          <div className="space-y-4">
            <QuickToggles me={me} />
            <VacationCard me={me} />
          </div>
        </div>
      )}
    </div>
  );
}
