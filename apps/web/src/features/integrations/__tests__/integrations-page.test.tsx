import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';

import type { IntegrationsView } from '@scheduler/shared';

import {
  API,
  calendarFixture,
  connectionFixture,
  failure,
  noIntegrations,
  ok,
} from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';
import { browser } from '../api.ts';

const PRIMARY = calendarFixture();
const HOLIDAYS = calendarFixture({
  id: '66666666-6666-4666-8666-666666666666',
  name: 'Holidays',
  isPrimary: false,
  accessRole: 'reader',
  writable: false,
  checkConflicts: false,
  isDestination: false,
});
const TEAM = calendarFixture({
  id: '77777777-7777-4777-8777-777777777777',
  name: 'Team',
  isPrimary: false,
  accessRole: 'writer',
  writable: true,
  checkConflicts: false,
  isDestination: false,
});

const connected = (overrides: Partial<IntegrationsView> = {}): IntegrationsView => ({
  ...noIntegrations,
  connections: [connectionFixture({ calendars: [PRIMARY, HOLIDAYS, TEAM] })],
  destinationCalendarId: PRIMARY.id,
  meetReady: true,
  ...overrides,
});

function serve(view: IntegrationsView) {
  server.use(http.get(`${API}/integrations`, () => HttpResponse.json(ok(view))));
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('integrations page', () => {
  it('keeps checking after connecting until the calendars arrive', async () => {
    let calls = 0;
    server.use(
      http.get(`${API}/integrations`, () => {
        calls += 1;
        // The list sync job has not run yet on the first read (just back from Google).
        return HttpResponse.json(
          ok(
            calls === 1
              ? connected({ connections: [connectionFixture({ calendars: [] })] })
              : connected(),
          ),
        );
      }),
    );
    renderRoute('/app/integrations?connected=google');

    expect(
      await screen.findByRole(
        'switch',
        { name: `Check ${PRIMARY.name} for conflicts` },
        { timeout: 8_000 },
      ),
    ).toBeInTheDocument();
    expect(calls).toBeGreaterThanOrEqual(2);
  });

  it('offers to connect when nothing is connected, and leaves for Google', async () => {
    serve(noIntegrations);
    server.use(
      http.post(`${API}/integrations/google/connect`, () =>
        HttpResponse.json(ok({ authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth?x=1' })),
      ),
    );
    const assign = vi.spyOn(browser, 'assign').mockImplementation(() => undefined);
    const { user } = renderRoute('/app/integrations');

    await user.click(await screen.findByRole('button', { name: 'Connect Google Calendar' }));

    await waitFor(() => {
      expect(assign).toHaveBeenCalledWith('https://accounts.google.com/o/oauth2/v2/auth?x=1');
    });
  });

  it('is in the owner navigation', async () => {
    serve(noIntegrations);
    renderRoute('/app');

    expect((await screen.findAllByRole('link', { name: 'Integrations' })).length).toBeGreaterThan(
      0,
    );
  });

  it('lists the calendars of an active account', async () => {
    serve(connected());
    renderRoute('/app/integrations');

    const card = await screen.findByRole('region', { name: 'jane@gmail.com' });
    expect(within(card).getByText('Connected')).toBeInTheDocument();
    expect(
      within(card).getByRole('switch', { name: 'Check Holidays for conflicts' }),
    ).toHaveAttribute('aria-checked', 'false');
    expect(
      within(card).getByRole('switch', { name: 'Check jane@gmail.com for conflicts' }),
    ).toHaveAttribute('aria-checked', 'true');
  });

  it('toggles "check for conflicts" at once and rolls back with a toast on failure', async () => {
    serve(connected());
    let release: () => void = () => undefined;
    server.use(
      http.patch(`${API}/integrations/calendars/${HOLIDAYS.id}`, async () => {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return HttpResponse.json(failure('INTERNAL', 'Boom'), { status: 500 });
      }),
    );
    const { user } = renderRoute('/app/integrations');
    const toggle = await screen.findByRole('switch', { name: 'Check Holidays for conflicts' });

    await user.click(toggle);
    expect(screen.getByRole('switch', { name: 'Check Holidays for conflicts' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    release();

    expect(
      await screen.findByText('Could not update Holidays. Please try again.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Check Holidays for conflicts' })).toHaveAttribute(
      'aria-checked',
      'false',
    );
  });

  it('sends the ignore options from the advanced section', async () => {
    serve(connected());
    let body: unknown;
    server.use(
      http.patch(`${API}/integrations/calendars/${PRIMARY.id}`, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(ok({ ...PRIMARY, ignoreAllDay: true }));
      }),
    );
    const { user } = renderRoute('/app/integrations');

    await user.click(await screen.findByText('Advanced options for jane@gmail.com'));
    await user.click(screen.getByRole('checkbox', { name: 'Ignore all-day events' }));

    await waitFor(() => {
      expect(body).toEqual({ ignoreAllDay: true });
    });
  });

  it('asks to reconnect an account whose access expired', async () => {
    serve(
      connected({
        connections: [connectionFixture({ status: 'NEEDS_RECONNECT', lastError: 'invalid_grant' })],
        meetReady: false,
      }),
    );
    server.use(
      http.post(`${API}/integrations/google/connect`, () =>
        HttpResponse.json(ok({ authorizeUrl: 'https://accounts.google.com/again' })),
      ),
    );
    const assign = vi.spyOn(browser, 'assign').mockImplementation(() => undefined);
    const { user } = renderRoute('/app/integrations');

    expect(await screen.findByText('Google access expired or was revoked')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reconnect' }));

    await waitFor(() => {
      expect(assign).toHaveBeenCalledWith('https://accounts.google.com/again');
    });
  });

  it('lists only writable calendars as destinations and saves the choice', async () => {
    serve(connected());
    let body: unknown;
    server.use(
      http.put(`${API}/integrations/destination`, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(ok(connected({ destinationCalendarId: TEAM.id })));
      }),
    );
    const { user } = renderRoute('/app/integrations');
    const picker = await screen.findByRole('radiogroup', { name: 'Add new bookings to' });

    expect(
      within(picker)
        .getAllByRole('radio')
        .map((radio) => radio.getAttribute('aria-label')),
    ).toEqual(['jane@gmail.com (jane@gmail.com)', 'Team (jane@gmail.com)']);
    await user.click(within(picker).getByRole('radio', { name: /^Team/ }));

    await waitFor(() => {
      expect(body).toEqual({ calendarId: TEAM.id });
    });
  });

  it('saves "let Google send invitations"', async () => {
    serve(connected());
    let body: unknown;
    server.use(
      http.patch(`${API}/integrations/settings`, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(ok({ googleSendsInvites: true }));
      }),
    );
    const { user } = renderRoute('/app/integrations');

    await user.click(
      await screen.findByRole('switch', { name: 'Let Google send invitations to attendees' }),
    );

    await waitFor(() => {
      expect(body).toEqual({ googleSendsInvites: true });
    });
  });

  it('explains missing permissions after the redirect and cleans the URL', async () => {
    serve(noIntegrations);
    const { router } = renderRoute('/app/integrations?error=missing_scopes');

    expect(
      await screen.findByText('Please allow all requested calendar permissions'),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(router.state.location.search).toBe('');
    });
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('confirms a fresh connection', async () => {
    serve(connected());
    renderRoute('/app/integrations?connected=google');

    expect(await screen.findByText('Google Calendar connected')).toBeInTheDocument();
  });

  it('starts a refresh, then disables the button for a while', async () => {
    serve(connected());
    server.use(
      http.post(`${API}/integrations/refresh`, () =>
        HttpResponse.json(ok({ enqueued: 1 }), { status: 202 }),
      ),
    );
    const { user } = renderRoute('/app/integrations');

    await user.click(await screen.findByRole('button', { name: 'Refresh now' }));

    expect(await screen.findByText('Refresh started')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Refresh now' })).toBeDisabled();
  });

  it('disconnects after confirming', async () => {
    let view = connected();
    server.use(
      http.get(`${API}/integrations`, () => HttpResponse.json(ok(view))),
      http.delete(`${API}/integrations/connections/:id`, () => {
        view = noIntegrations;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const { user } = renderRoute('/app/integrations');

    await user.click(await screen.findByRole('button', { name: 'Disconnect jane@gmail.com' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(
      within(dialog).getByText(/busy times from this account are removed/i),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Disconnect' }));

    await waitFor(() => {
      expect(screen.queryByRole('region', { name: 'jane@gmail.com' })).not.toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: 'Connect Google Calendar' })).toBeInTheDocument();
  });

  it('has no axe violations', async () => {
    serve(connected());
    const { container } = renderRoute('/app/integrations');
    await screen.findByRole('region', { name: 'jane@gmail.com' });

    expect((await axe(container)).violations).toEqual([]);
  });
});
