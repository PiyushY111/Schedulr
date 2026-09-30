import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';

import { usernameIssue } from '@scheduler/shared';

import { ApiError } from '../../../lib/api-client.ts';

import { publicEventQuery } from './queries.ts';

/** Loads `/public/:username/:eventSlug` for the event routes; 404 for unknown or hidden ones. */
export function usePublicEvent() {
  const { username = '', eventSlug = '' } = useParams<{ username: string; eventSlug: string }>();
  const valid = usernameIssue(username) === undefined;
  const query = useQuery({
    ...publicEventQuery(username.toLowerCase(), eventSlug.toLowerCase()),
    enabled: valid,
  });
  const notFound = !valid || (query.error instanceof ApiError && query.error.status === 404);
  return { ...query, notFound };
}
