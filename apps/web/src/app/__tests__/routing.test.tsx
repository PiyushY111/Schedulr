import { render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { describe, expect, it } from 'vitest';

import { Providers } from '../providers.tsx';
import { routes } from '../router.tsx';

function renderWithRouter(initialEntry: string) {
  const router = createMemoryRouter(routes, {
    initialEntries: [initialEntry],
  });

  return render(
    <Providers>
      <RouterProvider router={router} />
    </Providers>,
  );
}

describe('Application routing', () => {
  it('redirects from root / to /app and renders Dashboard', async () => {
    renderWithRouter('/');
    expect(await screen.findByRole('heading', { level: 1, name: 'Dashboard' })).toBeInTheDocument();
  });

  it('renders login route inside AuthLayout', async () => {
    renderWithRouter('/auth/login');
    expect(await screen.findByText('Welcome back')).toBeInTheDocument();
    expect(screen.getByText('Sign In (Phase 2)')).toBeInTheDocument();
  });

  it('renders signup route inside AuthLayout', async () => {
    renderWithRouter('/auth/signup');
    expect(await screen.findByText('Create owner account')).toBeInTheDocument();
    expect(screen.getByText('Complete Setup (Phase 2)')).toBeInTheDocument();
  });

  it('renders owner dashboard route with navigation landmark', async () => {
    renderWithRouter('/app');
    expect(await screen.findByRole('navigation', { name: 'Owner navigation' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeInTheDocument();
  });

  it('renders owner settings route', async () => {
    renderWithRouter('/app/settings');
    expect(await screen.findByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument();
    expect(screen.getByText('Profile Details')).toBeInTheDocument();
  });

  it('renders public profile for valid username', async () => {
    renderWithRouter('/alice');
    expect(await screen.findByText('@alice')).toBeInTheDocument();
    expect(screen.getByText('30-Minute Meeting')).toBeInTheDocument();
  });

  it('renders 404 for reserved username', async () => {
    renderWithRouter('/admin');
    expect(await screen.findByText('404 - Page Not Found')).toBeInTheDocument();
  });

  it('renders 404 for another reserved username (api)', async () => {
    renderWithRouter('/api');
    expect(await screen.findByText('404 - Page Not Found')).toBeInTheDocument();
  });

  it('renders 404 for unknown deep routes', async () => {
    renderWithRouter('/unknown/nested/nonexistent');
    expect(await screen.findByText('404 - Page Not Found')).toBeInTheDocument();
  });

  it('does not send invitees on a public 404 to the owner dashboard', async () => {
    renderWithRouter('/alice/unknown-event');
    expect(await screen.findByText('404 - Page Not Found')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Back to Dashboard/i })).not.toBeInTheDocument();
  });

  it('offers the dashboard link on an owner-area 404', async () => {
    renderWithRouter('/app/unknown-page');
    expect(await screen.findByRole('link', { name: /Back to Dashboard/i })).toHaveAttribute(
      'href',
      '/app',
    );
  });
});
