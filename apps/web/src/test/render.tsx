import { render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';

import { Providers } from '../app/providers.tsx';
import { createRoutes, registerSessionExpiry } from '../app/router.tsx';
import { createQueryClient } from '../lib/query-client.ts';

/** The whole app at `path`, with its own query cache (nothing leaks between tests). */
export function renderRoute(path: string, { strict = false } = {}) {
  // The app's real defaults (staleTime etc.), minus retries so failures surface at once.
  const queryClient = createQueryClient();
  queryClient.setDefaultOptions({
    queries: { ...queryClient.getDefaultOptions().queries, retry: false },
    mutations: { retry: false },
  });
  const router = createMemoryRouter(createRoutes(queryClient), { initialEntries: [path] });
  registerSessionExpiry(queryClient, router);
  const user = userEvent.setup();
  const app = (
    <Providers queryClient={queryClient}>
      <RouterProvider router={router} />
    </Providers>
  );
  const view = render(strict ? <StrictMode>{app}</StrictMode> : app);
  return { ...view, router, queryClient, user };
}
