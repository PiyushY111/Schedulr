import { useQuery } from '@tanstack/react-query';
import { CalendarDays } from 'lucide-react';
import { useEffect } from 'react';
import { useParams } from 'react-router-dom';

import { usernameIssue } from '@scheduler/shared';
import type { PublicProfile } from '@scheduler/shared';
import { Alert, Avatar, Button, Card, CardContent, CardHeader, Skeleton } from '@scheduler/ui';

import { ApiError, apiClient } from '../../lib/api-client.ts';
import { NotFound } from '../not-found.tsx';

const publicProfileQuery = (username: string) => ({
  queryKey: ['public-profile', username] as const,
  queryFn: () => apiClient.get<PublicProfile>(`/public/users/${encodeURIComponent(username)}`),
});

/** The tab title is the owner's name while this page is open. */
function useDocumentTitle(title: string | undefined) {
  useEffect(() => {
    if (title === undefined) return;
    const previous = document.title;
    document.title = title;
    return () => {
      document.title = previous;
    };
  }, [title]);
}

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
      <Alert role="alert" className="mx-auto flex max-w-xl items-center justify-between gap-4">
        <span>This page could not be loaded.</span>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            void refetch();
          }}
        >
          Try again
        </Button>
      </Alert>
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
        <div className="flex items-center justify-center gap-2 rounded-lg border border-dashed p-6 text-sm text-muted-foreground">
          <CalendarDays className="h-4 w-4" aria-hidden="true" />
          Event types will appear here.
        </div>
      </CardContent>
    </Card>
  );
}
