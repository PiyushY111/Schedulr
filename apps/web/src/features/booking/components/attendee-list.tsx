import { useQuery } from '@tanstack/react-query';

import { sessionAttendeesQuery } from '../api/queries.ts';

interface AttendeeListProps {
  username: string;
  slug: string;
  startUtc: string;
}

/** Phase 12: first names of who already joined this group time (events that show them). */
export function AttendeeList({ username, slug, startUtc }: AttendeeListProps) {
  const attendees = useQuery(sessionAttendeesQuery(username, slug, startUtc));
  const names = attendees.data?.firstNames ?? [];
  if (names.length === 0) return null;
  return (
    <p className="text-xs text-muted-foreground">
      <span className="font-medium text-foreground">Already joined:</span> {names.join(', ')}
    </p>
  );
}
