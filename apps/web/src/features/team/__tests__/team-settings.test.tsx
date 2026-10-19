import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { API, coHost, failure, owner } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';

const team = {
  members: [
    {
      id: owner.id,
      name: owner.name,
      email: owner.email,
      avatarUrl: null,
      role: 'OWNER',
      joinedAt: '2026-01-01T00:00:00.000Z',
    },
    {
      id: coHost.id,
      name: coHost.name,
      email: coHost.email,
      avatarUrl: null,
      role: 'CO_HOST',
      joinedAt: '2026-10-01T00:00:00.000Z',
    },
  ],
  invites: [
    {
      id: '9a1b2c3d-0000-4000-8000-000000000009',
      email: 'kim@example.com',
      name: null,
      expiresAt: '2026-10-20T00:00:00.000Z',
      expired: true,
      createdAt: '2026-10-13T00:00:00.000Z',
    },
  ],
};

const teamOk = () =>
  http.get(`${API}/team`, () => HttpResponse.json({ success: true, data: { team } }));

const asCoHost = () =>
  http.get(`${API}/auth/me`, () => HttpResponse.json({ success: true, data: { me: coHost } }));

describe('Team settings (owner)', () => {
  it('lists members and open invites', async () => {
    server.use(teamOk());

    renderRoute('/app/settings/team');

    expect(await screen.findByText('Sam Lee')).toBeInTheDocument();
    expect(screen.getByText('Owner')).toBeInTheDocument();
    expect(screen.getByText('kim@example.com')).toBeInTheDocument();
    expect(screen.getAllByText('Expired').length).toBeGreaterThan(0);
  });

  it('sends an invite without a name when the field is empty', async () => {
    let body: unknown;
    server.use(
      teamOk(),
      http.post(`${API}/team/invites`, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(
          { success: true, data: { invite: team.invites[0] } },
          { status: 201 },
        );
      }),
    );
    const { user } = renderRoute('/app/settings/team');

    await user.type(await screen.findByLabelText('Email'), 'new@example.com');
    await user.click(screen.getByRole('button', { name: 'Send invite' }));

    await waitFor(() => {
      expect(body).toEqual({ email: 'new@example.com' });
    });
  });

  it('shows a pending-invite conflict on the email field', async () => {
    server.use(
      teamOk(),
      http.post(`${API}/team/invites`, () =>
        HttpResponse.json(failure('INVITE_PENDING', 'pending'), { status: 409 }),
      ),
    );
    const { user } = renderRoute('/app/settings/team');

    await user.type(await screen.findByLabelText('Email'), 'kim@example.com');
    await user.click(screen.getByRole('button', { name: 'Send invite' }));

    expect(await screen.findByText(/already has an open invite/)).toBeInTheDocument();
  });

  it('removes a co-host after confirming', async () => {
    let removed = '';
    server.use(
      teamOk(),
      http.delete(`${API}/team/members/:id`, ({ params }) => {
        removed = String(params.id);
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const { user } = renderRoute('/app/settings/team');

    await user.click(await screen.findByRole('button', { name: 'Remove Sam Lee' }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Remove' }));

    await waitFor(() => {
      expect(removed).toBe(coHost.id);
    });
  });
});

describe('after removing a co-host (Phase 13 M3)', () => {
  it('lists what they still host and reassigns the round-robin ones', async () => {
    let reassigned = '';
    server.use(
      teamOk(),
      http.delete(`${API}/team/members/:id`, () => new HttpResponse(null, { status: 204 })),
      http.get(`${API}/team/members/:id/bookings`, () =>
        HttpResponse.json({
          success: true,
          data: {
            bookings: [
              { uid: 'bk_1', title: 'Demo', start: '2026-10-20T10:00:00Z', roundRobin: true },
            ],
          },
        }),
      ),
      http.post(`${API}/team/members/:id/reassign-bookings`, ({ params }) => {
        reassigned = String(params.id);
        return HttpResponse.json({
          success: true,
          data: { reassigned: ['bk_1'], failed: [], manual: [] },
        });
      }),
    );
    const { user } = renderRoute('/app/settings/team');

    await user.click(await screen.findByRole('button', { name: 'Remove Sam Lee' }));
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Remove' }),
    );
    const left = await screen.findByRole('region', { name: 'Upcoming bookings of Sam Lee' });
    expect(within(left).getByText(/Demo/)).toBeInTheDocument();
    await user.click(within(left).getByRole('button', { name: 'Reassign all' }));

    await waitFor(() => {
      expect(reassigned).toBe(coHost.id);
    });
  });
});

describe('co-host view of the app', () => {
  it('hides owner-only navigation and settings sections', async () => {
    server.use(asCoHost());

    renderRoute('/app/settings/profile');
    const nav = await screen.findByRole('navigation', { name: 'Owner navigation' });

    expect(within(nav).getByRole('link', { name: 'Availability' })).toBeInTheDocument();
    expect(within(nav).getByRole('link', { name: 'Integrations' })).toBeInTheDocument();
    for (const name of ['Dashboard', 'Event types', 'Bookings', 'Links', 'Email']) {
      expect(within(nav).queryByRole('link', { name })).not.toBeInTheDocument();
    }
    const sections = screen.getByRole('navigation', { name: 'Settings sections' });
    expect(within(sections).queryByRole('link', { name: 'Team' })).not.toBeInTheDocument();
    expect(
      within(sections).queryByRole('link', { name: 'Scheduling rules' }),
    ).not.toBeInTheDocument();
  });

  it.each(['/app', '/app/settings/team', '/app/event-types', '/app/links'])(
    'sends a co-host from %s to their availability',
    async (path) => {
      server.use(asCoHost());

      const { router } = renderRoute(path);

      await waitFor(() => {
        expect(router.state.location.pathname).toMatch(/^\/app\/availability/);
      });
    },
  );
});
