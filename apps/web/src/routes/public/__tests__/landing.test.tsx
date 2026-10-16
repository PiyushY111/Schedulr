import { screen } from '@testing-library/react';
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
    expect(screen.getByRole('link', { name: 'Create an account' })).toHaveAttribute(
      'href',
      '/auth/signup',
    );
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/auth/login');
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

    expect(await screen.findByRole('link', { name: 'Sign in' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Create an account' })).not.toBeInTheDocument();
  });
});
