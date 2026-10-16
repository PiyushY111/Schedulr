import { useQuery } from '@tanstack/react-query';
import { CalendarDays, ChevronRight, Clock, MapPin } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';

import { usernameIssue } from '@scheduler/shared';
import type { PublicEventSummary } from '@scheduler/shared';
import { Avatar, Card, Skeleton } from '@scheduler/ui';

import { EmptyState } from '../../components/page-header.tsx';
import { publicProfileQuery } from '../../features/booking/api/queries.ts';
import { VacationBanner } from '../../features/booking/components/vacation-banner.tsx';
import { durationsLabel, locationLabels } from '../../features/booking/lib/format.ts';
import { ApiError } from '../../lib/api-client.ts';
import { useDocumentTitle } from '../../lib/use-document-title.ts';
import { NotFound } from '../not-found.tsx';

import { LoadError } from './load-error.tsx';

function EventCard({ username, event }: { username: string; event: PublicEventSummary }) {
  return (
    <li>
      <Link
        to={`/${username}/${event.slug}`}
        className="group flex items-center gap-4 px-5 py-4 transition-colors hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:px-6"
      >
        <span
          className="h-10 w-1 shrink-0 rounded-full"
          style={{ backgroundColor: event.color }}
          aria-hidden="true"
        />
        <div className="min-w-0 flex-1 space-y-1">
          <p className="text-base font-bold tracking-tight group-hover:text-primary">
            {event.title}
          </p>
          <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
              {durationsLabel(event.durations)}
            </span>
            {locationLabels(event.locationKinds).map((label) => (
              <span key={label} className="inline-flex items-center gap-1.5">
                <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                {label}
              </span>
            ))}
          </p>
          {event.description && (
            <p className="line-clamp-2 whitespace-pre-line text-sm text-muted-foreground">
              {event.description}
            </p>
          )}
        </div>
        <ChevronRight
          className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-primary"
          aria-hidden="true"
        />
      </Link>
    </li>
  );
}

/** `/:username`: the owner and every public event type. */
export function Profile() {
  const { username = '' } = useParams<{ username: string }>();
  const valid = usernameIssue(username) === undefined; // reserved / malformed: no request at all
  const {
    data: profile,
    error,
    isPending,
    refetch,
  } = useQuery({
    ...publicProfileQuery(username.toLowerCase()),
    enabled: valid,
  });
  useDocumentTitle(profile?.name);

  if (!valid || (error instanceof ApiError && error.status === 404)) return <NotFound />;
  if (error) {
    return (
      <LoadError
        onRetry={() => {
          void refetch();
        }}
      />
    );
  }
  if (isPending) {
    return (
      <div aria-busy="true" className="mx-auto w-full max-w-2xl space-y-6">
        <span className="sr-only">Loading…</span>
        <Skeleton className="h-40 w-full rounded-xl" />
        <Skeleton className="h-48 w-full rounded-xl" />
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-2xl space-y-8">
      <header className="app-sage-panel space-y-4 rounded-xl p-6 sm:p-8">
        <div className="flex items-center gap-5">
          <Avatar
            src={profile.avatarUrl}
            name={profile.name}
            decorative
            className="h-20 w-20 text-2xl ring-4 ring-card"
          />
          <div className="min-w-0">
            <h1 className="text-[1.75rem] font-bold leading-tight tracking-tight sm:text-4xl">
              {profile.name}
            </h1>
            <p className="mt-1 text-sm font-semibold text-muted-foreground">@{profile.username}</p>
          </div>
        </div>
        {/* Plain text only: React escapes it, and newlines are kept by CSS. */}
        {profile.bio && (
          <p className="max-w-prose whitespace-pre-line text-base leading-relaxed">{profile.bio}</p>
        )}
      </header>
      {profile.vacation && <VacationBanner name={profile.name} vacation={profile.vacation} />}
      <section className="space-y-3">
        <h2 className="text-xl font-bold tracking-tight">Book a time</h2>
        {profile.events.length === 0 ? (
          <EmptyState icon={<CalendarDays />} title="No events are open for booking right now.">
            Check back later, or contact {profile.name} directly.
          </EmptyState>
        ) : (
          <Card className="overflow-hidden">
            <ul aria-label="Event types" className="divide-y">
              {profile.events.map((event) => (
                <EventCard key={event.slug} username={profile.username} event={event} />
              ))}
            </ul>
          </Card>
        )}
      </section>
    </div>
  );
}
