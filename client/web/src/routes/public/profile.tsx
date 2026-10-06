import { useQuery } from '@tanstack/react-query';
import { CalendarDays, ChevronRight, Clock } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';

import { usernameIssue } from '@scheduler/shared';
import type { PublicEventSummary } from '@scheduler/shared';
import { Avatar, Card, CardContent, CardHeader, Skeleton } from '@scheduler/ui';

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
        className="flex items-center gap-4 rounded-lg border border-l-4 p-4 transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        style={{ borderLeftColor: event.color }}
      >
        <div className="min-w-0 flex-1 space-y-1">
          <p className="font-semibold">{event.title}</p>
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
              {durationsLabel(event.durations)}
            </span>
            {locationLabels(event.locationKinds).map((label) => (
              <span key={label}>{label}</span>
            ))}
          </p>
          {event.description && (
            <p className="line-clamp-2 whitespace-pre-line text-sm">{event.description}</p>
          )}
        </div>
        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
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
  if (isPending) return <Skeleton className="h-64 w-full" />;

  return (
    <Card className="mx-auto max-w-xl shadow-lg">
      <CardHeader className="items-center gap-3 text-center">
        <Avatar
          src={profile.avatarUrl}
          name={profile.name}
          decorative
          className="h-24 w-24 text-2xl"
        />
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{profile.name}</h1>
          <p className="text-sm text-muted-foreground">@{profile.username}</p>
        </div>
      </CardHeader>
      <CardContent className="space-y-6">
        {/* Plain text only: React escapes it, and newlines are kept by CSS. */}
        {profile.bio && <p className="whitespace-pre-line text-center">{profile.bio}</p>}
        {profile.vacation && <VacationBanner name={profile.name} vacation={profile.vacation} />}
        {profile.events.length === 0 ? (
          <div className="flex items-center justify-center gap-2 rounded-lg border border-dashed p-6 text-sm text-muted-foreground">
            <CalendarDays className="h-4 w-4" aria-hidden="true" />
            No events are open for booking right now.
          </div>
        ) : (
          <ul aria-label="Event types" className="space-y-3">
            {profile.events.map((event) => (
              <EventCard key={event.slug} username={profile.username} event={event} />
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
