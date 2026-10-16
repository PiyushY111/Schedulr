import { screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { API, failure, owner } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server, signedOut } from '../../../test/server.ts';

describe('verify page', () => {
  it('posts the token exactly once, strips it from the URL, and confirms', async () => {
    const posted: unknown[] = [];
    server.use(
      http.post(`${API}/auth/verify-email`, async ({ request }) => {
        posted.push(await request.json());
        return HttpResponse.json({ success: true, data: { me: owner } });
      }),
    );
    const { router } = renderRoute('/auth/verify?token=tok-123');

    expect(await screen.findByRole('heading', { name: 'Email verified' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Continue to dashboard' })).toHaveAttribute(
      'href',
      '/app',
    );
    expect(posted).toEqual([{ token: 'tok-123' }]);
    expect(router.state.location.search).toBe('');
  });

  it('explains an invalid or expired link', async () => {
    server.use(
      http.post(`${API}/auth/verify-email`, () =>
        HttpResponse.json(failure('TOKEN_INVALID'), { status: 400 }),
      ),
    );
    renderRoute('/auth/verify?token=bad');

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This link is invalid or has expired.',
    );
  });
});

describe('forgot page', () => {
  it('always shows the same confirmation', async () => {
    server.use(
      signedOut(),
      http.post(`${API}/auth/password/forgot`, () =>
        HttpResponse.json({ success: true, data: { accepted: true } }, { status: 202 }),
      ),
    );
    const { user } = renderRoute('/auth/forgot');

    await user.type(await screen.findByLabelText('Email'), 'who@example.com');
    await user.click(screen.getByRole('button', { name: 'Send reset link' }));

    expect(
      await screen.findByText(
        'If an account exists for that email, we sent a link to reset the password.',
      ),
    ).toBeInTheDocument();
  });
});

describe('reset page', () => {
  it('requires the confirmation to match', async () => {
    server.use(signedOut());
    const { user } = renderRoute('/auth/reset?token=tok-1');

    await user.type(await screen.findByLabelText('New password'), 'amber-lantern-quartz-77');
    await user.type(screen.getByLabelText('Confirm password'), 'amber-lantern-quartz-78');
    await user.click(screen.getByRole('button', { name: 'Set new password' }));

    expect(await screen.findByLabelText('Confirm password')).toHaveAccessibleDescription(
      'Passwords do not match',
    );
  });

  it('sets the password with the token from the link and opens the dashboard', async () => {
    let body: unknown;
    server.use(
      signedOut(),
      http.post(`${API}/auth/password/reset`, async ({ request }) => {
        body = await request.json();
        server.use(
          http.get(`${API}/auth/me`, () =>
            HttpResponse.json({ success: true, data: { me: owner } }),
          ),
        );
        return HttpResponse.json({ success: true, data: { me: owner } });
      }),
    );
    const { user, router } = renderRoute('/auth/reset?token=tok-1');

    await user.type(await screen.findByLabelText('New password'), 'amber-lantern-quartz-77');
    await user.type(screen.getByLabelText('Confirm password'), 'amber-lantern-quartz-77');
    await user.click(screen.getByRole('button', { name: 'Set new password' }));

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/app');
    });
    expect(body).toEqual({ token: 'tok-1', password: 'amber-lantern-quartz-77' });
  });
});

describe('owner layout', () => {
  it('prompts an unverified owner and resends the email', async () => {
    let resent = 0;
    server.use(
      http.get(`${API}/auth/me`, () =>
        HttpResponse.json({ success: true, data: { me: { ...owner, emailVerified: false } } }),
      ),
      http.post(`${API}/auth/verify-email/resend`, () => {
        resent += 1;
        return HttpResponse.json({ success: true, data: { accepted: true } }, { status: 202 });
      }),
    );
    const { user } = renderRoute('/app');

    // Multi-user: say why the booking page answers "not found" until then.
    expect(await screen.findByText(/booking page stays hidden until you verify/i)).toBeVisible();
    await user.click(await screen.findByRole('button', { name: 'Resend email' }));

    expect(await screen.findByText(/sent a new verification link/i)).toBeInTheDocument();
    expect(resent).toBe(1);
  });

  it('logs out and returns to login', async () => {
    server.use(
      http.post(`${API}/auth/logout`, () => {
        server.use(signedOut());
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const { user, router } = renderRoute('/app');

    await user.click(await screen.findByRole('button', { name: 'Log out' }));

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/auth/login');
    });
  });
});
