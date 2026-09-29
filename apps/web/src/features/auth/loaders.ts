import type { QueryClient } from '@tanstack/react-query';
import { redirect } from 'react-router-dom';
import type { LoaderFunctionArgs } from 'react-router-dom';

import { meQueryOptions, setupStatusQueryOptions } from './api.ts';
import { parkLinkToken } from './pending-link-token.ts';

/** `/app/*`: anonymous visitors go to login, carrying where they wanted to be. */
export const requireOwnerLoader =
  (queryClient: QueryClient) =>
  async ({ request }: LoaderFunctionArgs) => {
    const me = await queryClient.query(meQueryOptions);
    if (me === null) {
      const url = new URL(request.url);
      const token = url.searchParams.get('token');
      if (token !== null) {
        parkLinkToken(url.pathname, token);
        url.searchParams.delete('token');
      }
      return redirect(`/auth/login?next=${encodeURIComponent(url.pathname + url.search)}`);
    }
    return null;
  };

/** Login / signup: a signed-in owner has nothing to do here. */
export const redirectIfAuthedLoader = (queryClient: QueryClient) => async () => {
  if ((await queryClient.query(meQueryOptions)) !== null) return redirect('/app');
  return null;
};

/** Signup exists only until the single owner is created. */
export const signupLoader = (queryClient: QueryClient) => async () => {
  const authed = await redirectIfAuthedLoader(queryClient)();
  if (authed !== null) return authed;
  const status = await queryClient.query(setupStatusQueryOptions);
  if (status.ownerExists) return redirect('/auth/login?notice=owner_exists');
  return null;
};
