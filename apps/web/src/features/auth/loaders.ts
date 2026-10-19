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

/** Anyone may sign up unless the operator has closed sign-up (SIGNUP_MODE=closed). */
export const signupLoader = (queryClient: QueryClient) => async () => {
  const authed = await redirectIfAuthedLoader(queryClient)();
  if (authed !== null) return authed;
  const status = await queryClient.query(setupStatusQueryOptions);
  if (!status.signupOpen) return redirect('/auth/login?notice=signup_closed');
  return null;
};

/** Phase 13: where a co-host lands; every owner-only page sends them here. */
export const CO_HOST_HOME = '/app/availability';

/**
 * Phase 13 M0: owner-only pages (event types, links, team…). Co-hosts go to their availability;
 * the server answers 403 anyway, this only keeps them off pages they cannot use.
 */
export const requireOwnerRoleLoader = (queryClient: QueryClient) => async () => {
  const me = await queryClient.query(meQueryOptions);
  return me?.role === 'CO_HOST' ? redirect(CO_HOST_HOME) : null;
};

/** `/app/email/*` (multi-user): the delivery log is the operator's; others go to the dashboard. */
export const requireAdminLoader = (queryClient: QueryClient) => async () => {
  const me = await queryClient.query(meQueryOptions);
  return me?.isAdmin ? null : redirect('/app');
};

/** `/`: signed-in owners go to the app; visitors see the landing page with sign-up status ready. */
export const landingLoader = (queryClient: QueryClient) => async () => {
  const authed = await redirectIfAuthedLoader(queryClient)();
  if (authed !== null) return authed;
  // A failed status check must not break the landing page; it just hides "Create an account".
  await queryClient.query(setupStatusQueryOptions).catch(() => undefined);
  return null;
};
