import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { renderRoute } from '../../test/render.tsx';
import { signedOut, server } from '../../test/server.ts';

describe('Application routing', () => {
  it('sends the signed-in owner from / to the dashboard', async () => {
    renderRoute('/');

    expect(await screen.findByRole('heading', { level: 1, name: /, Jane$/ })).toBeInTheDocument();
  });

  it('renders the login page for anonymous visitors', async () => {
    server.use(signedOut());
    renderRoute('/auth/login');

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Welcome back' }),
    ).toBeInTheDocument();
  });

  it('opens settings on the profile section (lazy loaded)', async () => {
    const { router } = renderRoute('/app/settings');

    expect(await screen.findByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument();
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/app/settings/profile');
    });
    expect(screen.getByRole('navigation', { name: 'Settings sections' })).toBeInTheDocument();
  });

  it('renders 404 for reserved usernames and unknown deep routes', async () => {
    renderRoute('/api');
    expect(await screen.findByText('We can’t find that page')).toBeInTheDocument();
  });

  it('does not send invitees on a public 404 to the owner dashboard', async () => {
    renderRoute('/jane/unknown-event');

    expect(await screen.findByText('We can’t find that page')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Back to Dashboard/i })).not.toBeInTheDocument();
  });

  it('offers the dashboard link on an owner-area 404', async () => {
    renderRoute('/app/unknown-page');

    expect(await screen.findByRole('link', { name: /Back to Dashboard/i })).toHaveAttribute(
      'href',
      '/app',
    );
  });
});
