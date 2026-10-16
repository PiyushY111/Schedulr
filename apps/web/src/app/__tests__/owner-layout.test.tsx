import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { API, owner } from '../../test/fixtures.ts';
import { renderRoute } from '../../test/render.tsx';
import { server } from '../../test/server.ts';

const renderOwnerRoute = (path = '/app') => renderRoute(path);

describe('OwnerLayout responsive features', () => {
  it('renders skip link and main landmark', async () => {
    renderOwnerRoute('/app');
    const skipLink = await screen.findByText('Skip to main content');
    expect(skipLink).toBeInTheDocument();
    expect(skipLink).toHaveAttribute('href', '#main');

    const main = document.getElementById('main');
    expect(main).toBeInTheDocument();
  });

  it('renders desktop navigation sidebar', async () => {
    renderOwnerRoute('/app');
    const desktopNav = await screen.findByRole('navigation', { name: 'Owner navigation' });
    expect(desktopNav).toBeInTheDocument();

    const dashboardLink = screen.getByRole('link', { name: /Dashboard/i });
    expect(dashboardLink).toBeInTheDocument();
    expect(dashboardLink).toHaveAttribute('href', '/app');
  });

  it('marks the section of a nested page as current (DevClub UI HookSidebar)', async () => {
    renderOwnerRoute('/app/settings/profile');
    const nav = await screen.findByRole('navigation', { name: 'Owner navigation' });

    expect(within(nav).getByRole('link', { name: 'Settings' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(within(nav).getByRole('link', { name: 'Dashboard' })).not.toHaveAttribute(
      'aria-current',
    );
  });

  it('opens mobile sheet drawer when clicking menu button', async () => {
    renderOwnerRoute('/app');
    const menuBtn = await screen.findByRole('button', { name: 'Open mobile menu' });
    expect(menuBtn).toBeInTheDocument();

    fireEvent.click(menuBtn);

    const mobileNav = await screen.findByRole('navigation', {
      name: 'Mobile owner navigation',
    });
    expect(mobileNav).toBeInTheDocument();
  });
});

describe('admin-only Email section (multi-user)', () => {
  const asMember = () =>
    http.get(`${API}/auth/me`, () =>
      HttpResponse.json({ success: true, data: { me: { ...owner, isAdmin: false } } }),
    );

  it('hides the Email nav item and never asks for email alerts', async () => {
    let alertRequests = 0;
    server.use(
      asMember(),
      http.get(`${API}/email/alerts`, () => {
        alertRequests += 1;
        return HttpResponse.json({ success: true, data: [] });
      }),
    );
    renderOwnerRoute('/app/settings/profile');
    const nav = await screen.findByRole('navigation', { name: 'Owner navigation' });

    expect(within(nav).getByRole('link', { name: 'Settings' })).toBeInTheDocument();
    expect(within(nav).queryByRole('link', { name: 'Email' })).not.toBeInTheDocument();
    expect(alertRequests).toBe(0);
  });

  it('sends a non-admin who opens an Email page back to the dashboard', async () => {
    server.use(asMember());
    const { router } = renderOwnerRoute('/app/email/messages');

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/app');
    });
  });

  it('shows the Email nav item to the operator', async () => {
    renderOwnerRoute('/app/settings/profile');
    const nav = await screen.findByRole('navigation', { name: 'Owner navigation' });

    expect(within(nav).getByRole('link', { name: 'Email' })).toHaveAttribute('href', '/app/email');
  });
});
