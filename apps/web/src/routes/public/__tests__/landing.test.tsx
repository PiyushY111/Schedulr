import { screen, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { axe } from 'vitest-axe';

import { API } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server, signedOut } from '../../../test/server.ts';

describe('landing page (multi-user)', () => {
  it('invites anonymous visitors to sign up or sign in', async () => {
    server.use(signedOut());
    const { container } = renderRoute('/');

    expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument();
    // In the hero and again at the end of the page.
    expect(await screen.findAllByRole('link', { name: 'Create an account' })).toHaveLength(2);
    for (const link of screen.getAllByRole('link', { name: 'Create an account' }))
      expect(link).toHaveAttribute('href', '/auth/signup');
    for (const link of screen.getAllByRole('link', { name: 'Sign in' }))
      expect(link).toHaveAttribute('href', '/auth/login');
    expect(screen.getByRole('link', { name: 'Privacy' })).toHaveAttribute('href', '/privacy');
    expect((await axe(container)).violations).toEqual([]);
  });

  it('offers only sign-in while sign-up is closed', async () => {
    server.use(
      signedOut(),
      http.get(`${API}/auth/setup-status`, () =>
        HttpResponse.json({ success: true, data: { signupOpen: false, googleEnabled: false } }),
      ),
    );
    renderRoute('/');

    expect((await screen.findAllByRole('link', { name: 'Sign in' })).length).toBeGreaterThan(0);
    expect(screen.queryByRole('link', { name: 'Create an account' })).not.toBeInTheDocument();
    expect(screen.getByText(/New sign-ups are paused/)).toBeInTheDocument();
  });

  it('explains what Schedulr does: the steps, the features and the common questions', async () => {
    server.use(signedOut());
    renderRoute('/');

    const steps = within(await screen.findByRole('region', { name: 'How it works' }));
    expect(steps.getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByRole('heading', { name: 'Google Calendar sync' })).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Easy for the people booking you' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Do the people booking me need an account?')).toBeInTheDocument();
  });
});
