import { act, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { API, failure, owner } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server, signedOut } from '../../../test/server.ts';
import type { TurnstileApi, TurnstileRenderOptions } from '../../booking/lib/turnstile.ts';

const signupOpen = () =>
  http.get(`${API}/auth/setup-status`, () =>
    HttpResponse.json({ success: true, data: { signupOpen: true, googleEnabled: false } }),
  );

async function fill(
  user: ReturnType<typeof renderRoute>['user'],
  password = 'violet-teapot-orbit-42',
) {
  await user.type(await screen.findByLabelText('Name'), 'Jane Doe');
  await user.type(screen.getByLabelText('Email'), 'jane@example.com');
  await user.type(screen.getByLabelText('Username'), 'jane');
  await user.type(screen.getByLabelText('Password'), password);
  await user.click(screen.getByRole('button', { name: 'Create account' }));
}

describe('signup page', () => {
  it('redirects to login when the operator has closed sign-up', async () => {
    server.use(
      signedOut(),
      http.get(`${API}/auth/setup-status`, () =>
        HttpResponse.json({ success: true, data: { signupOpen: false, googleEnabled: false } }),
      ),
    );
    const { router } = renderRoute('/auth/signup');

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/auth/login');
    });
    expect(await screen.findByText(/sign-up is closed/i)).toBeInTheDocument();
  });

  it('stays open after other people have signed up (multi-user)', async () => {
    server.use(signedOut());
    renderRoute('/auth/signup');

    expect(await screen.findByRole('heading', { name: 'Create your account' })).toBeInTheDocument();
  });

  it('puts EMAIL_TAKEN on the email field', async () => {
    server.use(
      signedOut(),
      http.post(`${API}/auth/signup`, () =>
        HttpResponse.json(failure('EMAIL_TAKEN', 'taken'), { status: 409 }),
      ),
    );
    const { user } = renderRoute('/auth/signup');

    await fill(user);

    await waitFor(() => {
      expect(screen.getByLabelText('Email')).toHaveAccessibleDescription(/already has an account/i);
    });
  });

  it('validates with the shared schema before sending anything', async () => {
    server.use(signedOut(), signupOpen());
    const { user } = renderRoute('/auth/signup');

    await fill(user, 'short');

    expect(await screen.findByLabelText('Password')).toHaveAccessibleDescription(
      /at least 12 characters/i,
    );
  });

  it('creates the owner with the browser time zone and opens the app', async () => {
    let body: Record<string, unknown> = {};
    server.use(
      signedOut(),
      signupOpen(),
      http.post(`${API}/auth/signup`, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        server.use(
          http.get(`${API}/auth/me`, () =>
            HttpResponse.json({ success: true, data: { me: owner } }),
          ),
        );
        return HttpResponse.json({ success: true, data: { me: owner } }, { status: 201 });
      }),
    );
    const { user, router } = renderRoute('/auth/signup');

    await fill(user);

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/app');
    });
    expect(body).toMatchObject({ email: 'jane@example.com', username: 'jane', name: 'Jane Doe' });
    expect(body.timeZone).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
  });

  it('puts server field errors on the matching field', async () => {
    server.use(
      signedOut(),
      signupOpen(),
      http.post(`${API}/auth/signup`, () =>
        HttpResponse.json(
          failure('VALIDATION_FAILED', 'Invalid request', {
            body: { formErrors: [], fieldErrors: { password: ['common'] } },
          }),
          { status: 400 },
        ),
      ),
    );
    const { user } = renderRoute('/auth/signup');

    await fill(user);

    await waitFor(() => {
      expect(screen.getByLabelText('Password')).toHaveAccessibleDescription(/too common/i);
    });
  });
});

describe('signup bot protection (multi-user)', () => {
  afterEach(() => {
    delete window.turnstile;
  });

  it('waits for the security check, then sends the form token and Turnstile token', async () => {
    let widget: TurnstileRenderOptions | undefined;
    window.turnstile = {
      render: vi.fn((_el: HTMLElement, options: TurnstileRenderOptions) => {
        widget = options;
        return 'w1';
      }),
      reset: vi.fn(),
      remove: vi.fn(),
    } satisfies TurnstileApi;
    let body: Record<string, unknown> = {};
    server.use(
      signedOut(),
      http.get(`${API}/auth/signup/challenge`, () =>
        HttpResponse.json({
          success: true,
          data: { botCheck: { turnstileSiteKey: 'site-key', formToken: 'v1.1.mac' } },
        }),
      ),
      http.post(`${API}/auth/signup`, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ success: true, data: { me: owner } }, { status: 201 });
      }),
    );
    const { user } = renderRoute('/auth/signup');

    expect(await screen.findByRole('group', { name: 'Security check' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create account' })).toBeDisabled();
    await waitFor(() => {
      expect(widget).toBeDefined();
    });
    act(() => widget?.callback?.('tok-1'));
    await fill(user);

    await waitFor(() => {
      expect(body.bot).toEqual({ formToken: 'v1.1.mac', turnstileToken: 'tok-1' });
    });
  });
});
