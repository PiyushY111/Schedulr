import { screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { API, failure, owner } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server, signedOut } from '../../../test/server.ts';

function loginSucceeds() {
  let body: unknown;
  server.use(
    http.post(`${API}/auth/login`, async ({ request }) => {
      body = await request.json();
      // From now on the browser is signed in.
      server.use(
        http.get(`${API}/auth/me`, () => HttpResponse.json({ success: true, data: { me: owner } })),
      );
      return HttpResponse.json(
        { success: true, data: { me: owner } },
        { headers: { 'X-CSRF-Token': 'sess' } },
      );
    }),
  );
  return () => body;
}

async function fillAndSubmit(
  user: ReturnType<typeof renderRoute>['user'],
  email: string,
  password: string,
) {
  await user.type(await screen.findByLabelText('Email'), email);
  await user.type(screen.getByLabelText('Password'), password);
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
}

describe('login page', () => {
  it('signs in and lands on the requested page', async () => {
    server.use(signedOut());
    const sent = loginSucceeds();
    const { user, router } = renderRoute('/auth/login?next=%2Fapp%2Fsettings');

    await fillAndSubmit(user, 'jane@example.com', 'violet-teapot-orbit-42');

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/app/settings');
    });
    expect(sent()).toEqual({ email: 'jane@example.com', password: 'violet-teapot-orbit-42' });
  });

  it('shows one generic message for wrong credentials', async () => {
    server.use(
      signedOut(),
      http.post(`${API}/auth/login`, () =>
        HttpResponse.json(failure('INVALID_CREDENTIALS', 'Email or password is incorrect'), {
          status: 401,
        }),
      ),
    );
    const { user } = renderRoute('/auth/login');

    await fillAndSubmit(user, 'jane@example.com', 'wrong-password');

    expect(await screen.findByRole('alert')).toHaveTextContent('Email or password is incorrect.');
  });

  it('shows the lockout in minutes from Retry-After', async () => {
    server.use(
      signedOut(),
      http.post(`${API}/auth/login`, () =>
        HttpResponse.json(failure('ACCOUNT_LOCKED'), {
          status: 429,
          headers: { 'Retry-After': '840' },
        }),
      ),
    );
    const { user } = renderRoute('/auth/login');

    await fillAndSubmit(user, 'jane@example.com', 'violet-teapot-orbit-42');

    expect(await screen.findByRole('alert')).toHaveTextContent('Try again in 14 minutes.');
  });

  it('validates on the client and focuses the first invalid field', async () => {
    server.use(signedOut());
    const { user } = renderRoute('/auth/login');

    await user.click(await screen.findByRole('button', { name: 'Sign in' }));

    const email = screen.getByLabelText('Email');
    expect(email).toHaveAttribute('aria-invalid', 'true');
    expect(email).toHaveFocus();
    expect(email).toHaveAccessibleDescription(/valid email/i);
  });

  it('toggles password visibility with a real pressed-state button', async () => {
    server.use(signedOut());
    const { user } = renderRoute('/auth/login');
    const toggle = await screen.findByRole('button', { name: 'Show password' });

    await user.click(toggle);

    expect(screen.getByLabelText('Password')).toHaveAttribute('type', 'text');
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
  });

  it.each([
    ['google_not_linked', /not linked to this account/i],
    ['oauth_state', /sign-in expired or was interrupted/i],
    ['email_exists', /already has an account/i],
    ['signup_closed', /sign-up is closed/i],
  ])('explains ?error=%s', async (code, text) => {
    server.use(signedOut());
    renderRoute(`/auth/login?error=${code}`);

    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it('offers Google only when it is configured', async () => {
    server.use(
      signedOut(),
      http.get(`${API}/auth/setup-status`, () =>
        HttpResponse.json({ success: true, data: { signupOpen: true, googleEnabled: true } }),
      ),
    );
    renderRoute('/auth/login?next=%2Fapp%2Fsettings');

    const google = await screen.findByRole('link', { name: 'Continue with Google' });
    expect(google).toHaveAttribute(
      'href',
      '/api/v1/auth/google/start?intent=login&next=%2Fapp%2Fsettings',
    );
  });

  it('links to sign-up only while sign-up is open', async () => {
    server.use(signedOut());
    const { unmount } = renderRoute('/auth/login');

    expect(await screen.findByRole('link', { name: 'Create an account' })).toHaveAttribute(
      'href',
      '/auth/signup',
    );
    unmount();

    server.use(
      http.get(`${API}/auth/setup-status`, () =>
        HttpResponse.json({ success: true, data: { signupOpen: false, googleEnabled: false } }),
      ),
    );
    renderRoute('/auth/login');
    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Create an account' })).not.toBeInTheDocument();
  });

  it('sends a signed-in owner straight to the app', async () => {
    const { router } = renderRoute('/auth/login');

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/app');
    });
  });
});

describe('owner guard', () => {
  it('redirects anonymous visitors to login with next, then back after login', async () => {
    server.use(signedOut());
    loginSucceeds();
    const { user, router } = renderRoute('/app/settings');

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/auth/login');
    });
    expect(router.state.location.search).toBe('?next=%2Fapp%2Fsettings');

    await fillAndSubmit(user, 'jane@example.com', 'violet-teapot-orbit-42');

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/app/settings');
    });
  });
});
