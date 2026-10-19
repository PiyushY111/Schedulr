import { screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { API, coHost, failure } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server, signedOut } from '../../../test/server.ts';

const TOKEN = 'a'.repeat(43);
const invite = {
  email: 'sam@example.com',
  name: 'Sam Lee',
  ownerName: 'Jane Doe',
  expiresAt: '2026-10-26T10:00:00.000Z',
};

const previewOk = () =>
  http.get(`${API}/auth/invites/${TOKEN}`, () =>
    HttpResponse.json({ success: true, data: { invite } }),
  );

describe('accept invite page', () => {
  it('shows who invited you and prefills the name', async () => {
    server.use(signedOut(), previewOk());

    renderRoute(`/auth/invite/${TOKEN}`);

    expect(
      await screen.findByRole('heading', { name: 'Join Jane Doe on Schedulr' }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toHaveValue('sam@example.com');
    expect(screen.getByLabelText('Name')).toHaveValue('Sam Lee');
  });

  it('creates the account with the browser zone and opens the app', async () => {
    let body: Record<string, unknown> = {};
    server.use(
      signedOut(),
      previewOk(),
      http.post(`${API}/auth/invites/${TOKEN}/accept`, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ success: true, data: { me: coHost } }, { status: 201 });
      }),
    );
    const { user, router } = renderRoute(`/auth/invite/${TOKEN}`);

    await user.type(await screen.findByLabelText('Password'), 'amber-lantern-quartz-77');
    await user.click(screen.getByRole('button', { name: /Accept invite/ }));

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/app/availability');
    });
    expect(body).toMatchObject({ name: 'Sam Lee', password: 'amber-lantern-quartz-77' });
    expect(typeof body.timeZone).toBe('string');
  });

  it('explains an expired or used link (410)', async () => {
    server.use(
      signedOut(),
      http.get(`${API}/auth/invites/${TOKEN}`, () =>
        HttpResponse.json(failure('INVITE_INVALID', 'gone'), { status: 410 }),
      ),
    );

    renderRoute(`/auth/invite/${TOKEN}`);

    expect(
      await screen.findByRole('heading', { name: 'This invite has expired' }),
    ).toBeInTheDocument();
  });

  it('asks a signed-in owner to log out first', async () => {
    renderRoute(`/auth/invite/${TOKEN}`);

    expect(await screen.findByRole('heading', { name: 'Log out first' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Log out' })).toBeInTheDocument();
  });

  it('shows the Google wrong-account error from the callback', async () => {
    server.use(signedOut(), previewOk());

    renderRoute(`/auth/invite/${TOKEN}?error=invite_email_mismatch`);

    expect(await screen.findByText(/uses a different email/)).toBeInTheDocument();
  });
});
