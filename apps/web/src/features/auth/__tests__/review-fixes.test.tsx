import { screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { API, failure, owner } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server, signedOut } from '../../../test/server.ts';

describe('server errors never vanish', () => {
  it('shows an alert when the server rejects a field the form does not render', async () => {
    server.use(
      signedOut(),
      http.get(`${API}/auth/setup-status`, () =>
        HttpResponse.json({ success: true, data: { ownerExists: false, googleEnabled: false } }),
      ),
      http.post(`${API}/auth/signup`, () =>
        HttpResponse.json(
          failure('VALIDATION_FAILED', 'Invalid request', {
            body: { formErrors: [], fieldErrors: { timeZone: ['Must be an IANA time zone'] } },
          }),
          { status: 400 },
        ),
      ),
    );
    const { user } = renderRoute('/auth/signup');

    await user.type(await screen.findByLabelText('Name'), 'Jane Doe');
    await user.type(screen.getByLabelText('Email'), 'jane@example.com');
    await user.type(screen.getByLabelText('Username'), 'jane');
    await user.type(screen.getByLabelText('Password'), 'violet-teapot-orbit-42');
    await user.click(screen.getByRole('button', { name: 'Create account' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /check the highlighted fields|time zone/i,
    );
  });
});

describe('session loss', () => {
  it('sends the owner to login (keeping the page) when the session dies mid-use', async () => {
    server.use(
      http.patch(`${API}/me/profile`, () =>
        HttpResponse.json(failure('UNAUTHORIZED', 'Authentication required'), { status: 401 }),
      ),
    );
    const { user, router } = renderRoute('/app/settings/profile');
    const name = await screen.findByLabelText('Name');

    server.use(signedOut());
    await user.type(name, '!');
    await user.click(screen.getByRole('button', { name: 'Save profile' }));

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/auth/login');
    });
    expect(router.state.location.search).toBe('?next=%2Fapp%2Fsettings%2Fprofile');
  });

  it('keeps the session and says so when logout fails', async () => {
    server.use(
      http.post(`${API}/auth/logout`, () =>
        HttpResponse.json(failure('INTERNAL', 'boom'), { status: 500 }),
      ),
    );
    const { user, router } = renderRoute('/app');

    await user.click(await screen.findByRole('button', { name: 'Log out' }));

    expect(await screen.findByText(/could not log out/i)).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/app');
  });
});

describe('link tokens', () => {
  it('keeps an email-change token out of the login URL and still confirms after signing in', async () => {
    let confirmed: unknown;
    server.use(
      signedOut(),
      http.post(`${API}/auth/login`, () => {
        server.use(
          http.get(`${API}/auth/me`, () =>
            HttpResponse.json({ success: true, data: { me: owner } }),
          ),
        );
        return HttpResponse.json({ success: true, data: { me: owner } });
      }),
      http.post(`${API}/me/email/confirm`, async ({ request }) => {
        confirmed = await request.json();
        return HttpResponse.json({
          success: true,
          data: { me: { ...owner, email: 'new@example.com' } },
        });
      }),
    );
    const { user, router } = renderRoute('/app/settings/confirm-email?token=secret-tok');

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/auth/login');
    });
    expect(router.state.location.search).not.toContain('secret-tok');

    // The location switches before the login page has rendered: wait for the field.
    await user.type(await screen.findByLabelText('Email'), 'jane@example.com');
    await user.type(screen.getByLabelText('Password'), 'violet-teapot-orbit-42');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByText('Your email is now new@example.com.')).toBeInTheDocument();
    expect(confirmed).toEqual({ token: 'secret-tok' });
  });

  it('posts a verify token exactly once under StrictMode', async () => {
    const posted: unknown[] = [];
    server.use(
      http.post(`${API}/auth/verify-email`, async ({ request }) => {
        posted.push(await request.json());
        return HttpResponse.json({ success: true, data: { me: owner } });
      }),
    );
    renderRoute('/auth/verify?token=tok-1', { strict: true });

    expect(await screen.findByRole('heading', { name: 'Email verified' })).toBeInTheDocument();
    expect(posted).toHaveLength(1);
  });

  it('ignores unknown or prototype-named ?error values', async () => {
    server.use(signedOut());
    renderRoute('/auth/login?error=constructor');

    await screen.findByRole('heading', { name: 'Welcome back' });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(document.body.textContent).not.toMatch(/function|native code/);
  });
});

describe('username availability', () => {
  it('explains locally invalid names without asking the server', async () => {
    let asked = 0;
    server.use(
      http.get(`${API}/users/username-availability`, () => {
        asked += 1;
        return HttpResponse.json({ success: true, data: { available: true } });
      }),
    );
    const { user } = renderRoute('/app/settings/profile');
    const username = await screen.findByLabelText('Username');

    await user.clear(username);
    await user.type(username, 'a--b');

    expect(await screen.findByText('Use letters, numbers and single hyphens')).toBeInTheDocument();
    expect(asked).toBe(0);
  });
});

describe('public profile errors', () => {
  it('shows a retryable error (not a 404) when the server fails', async () => {
    server.use(
      http.get(`${API}/public/users/jane`, () =>
        HttpResponse.json(failure('INTERNAL', 'boom'), { status: 500 }),
      ),
    );
    renderRoute('/jane');

    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.queryByText('404 - Page Not Found')).toBeNull();
  });
});
