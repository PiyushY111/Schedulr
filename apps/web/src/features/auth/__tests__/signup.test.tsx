import { screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { API, failure, owner } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server, signedOut } from '../../../test/server.ts';

const noOwnerYet = () =>
  http.get(`${API}/auth/setup-status`, () =>
    HttpResponse.json({ success: true, data: { ownerExists: false, googleEnabled: false } }),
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
  it('redirects to login when the site already has an owner', async () => {
    server.use(signedOut());
    const { router } = renderRoute('/auth/signup');

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/auth/login');
    });
    expect(
      await screen.findByText('This site already has an owner. Sign in instead.'),
    ).toBeInTheDocument();
  });

  it('validates with the shared schema before sending anything', async () => {
    server.use(signedOut(), noOwnerYet());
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
      noOwnerYet(),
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
      noOwnerYet(),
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
