import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { API, failure, owner } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';

describe('preferences', () => {
  it('previews the chosen format and saves it', async () => {
    let body: unknown;
    server.use(
      http.patch(`${API}/me/preferences`, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({
          success: true,
          data: { me: { ...owner, timeFormat: 'H12', weekStart: 'SUNDAY' } },
        });
      }),
    );
    const { user, queryClient } = renderRoute('/app/settings/preferences');
    expect(await screen.findByText(/Monday, 09:00/)).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Week starts on'), 'SUNDAY');
    await user.click(screen.getByRole('radio', { name: '12-hour (9:00 AM)' }));

    expect(screen.getByText(/Sunday, 9:00\s?AM/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save preferences' }));

    expect(await screen.findByText('Preferences saved')).toBeInTheDocument();
    expect(body).toEqual({ weekStart: 'SUNDAY', timeFormat: 'H12' });
    expect(queryClient.getQueryData<typeof owner>(['me'])?.timeFormat).toBe('H12');
  });

  it('rejects an unknown time zone', async () => {
    const { user } = renderRoute('/app/settings/preferences');
    const zone = await screen.findByLabelText('Time zone');

    await user.clear(zone);
    await user.type(zone, 'Mars/Base');
    await user.click(screen.getByRole('button', { name: 'Save preferences' }));

    await waitFor(() => {
      expect(screen.getByLabelText('Time zone')).toHaveAccessibleDescription(/IANA time zone/);
    });
  });
});

const sessions = [
  {
    id: 's1',
    userAgent:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
    ipPrefix: '203.0.113.0/24',
    createdAt: '2026-09-29T10:00:00.000Z',
    lastSeenAt: new Date().toISOString(),
    current: true,
  },
  {
    id: 's2',
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
    ipPrefix: '198.51.100.0/24',
    createdAt: '2026-09-28T10:00:00.000Z',
    lastSeenAt: '2026-09-28T10:00:00.000Z',
    current: false,
  },
];

describe('security', () => {
  it('lists sessions with a device label and marks this device', async () => {
    server.use(
      http.get(`${API}/me/sessions`, () => HttpResponse.json({ success: true, data: sessions })),
    );
    renderRoute('/app/settings/security');

    const list = await screen.findByRole('list', { name: 'Signed-in devices' });
    expect(within(list).getByText('Chrome on macOS')).toBeInTheDocument();
    expect(within(list).getByText('Safari on iOS')).toBeInTheDocument();
    expect(within(list).getByText('This device')).toBeInTheDocument();
  });

  it('logs out other devices after confirming, and reports the count', async () => {
    server.use(
      http.get(`${API}/me/sessions`, () => HttpResponse.json({ success: true, data: sessions })),
      http.post(`${API}/me/sessions/revoke-others`, () =>
        HttpResponse.json({ success: true, data: { revoked: 1 } }),
      ),
    );
    const { user } = renderRoute('/app/settings/security');

    await user.click(await screen.findByRole('button', { name: 'Log out other devices' }));
    const dialog = await screen.findByRole('dialog', { name: 'Log out other devices?' });
    await user.click(within(dialog).getByRole('button', { name: 'Log them out' }));

    expect(await screen.findByText('Logged out 1 other device')).toBeInTheDocument();
  });

  it('puts a wrong current password on its field', async () => {
    server.use(
      http.get(`${API}/me/sessions`, () => HttpResponse.json({ success: true, data: sessions })),
      http.post(`${API}/me/password`, () =>
        HttpResponse.json(failure('INVALID_CREDENTIALS', 'Current password is incorrect'), {
          status: 400,
        }),
      ),
    );
    const { user } = renderRoute('/app/settings/security');

    await user.type(await screen.findByLabelText('Current password'), 'wrong-password');
    await user.type(screen.getByLabelText('New password'), 'amber-lantern-quartz-77');
    await user.type(screen.getByLabelText('Confirm new password'), 'amber-lantern-quartz-77');
    await user.click(screen.getByRole('button', { name: 'Change password' }));

    await waitFor(() => {
      expect(screen.getByLabelText('Current password')).toHaveAccessibleDescription(/incorrect/i);
    });
  });

  it('cannot unlink Google without a password, and says why', async () => {
    server.use(
      http.get(`${API}/me/sessions`, () => HttpResponse.json({ success: true, data: sessions })),
      http.get(`${API}/auth/me`, () =>
        HttpResponse.json({
          success: true,
          data: { me: { ...owner, googleLinked: true, hasPassword: false } },
        }),
      ),
      http.get(`${API}/auth/setup-status`, () =>
        HttpResponse.json({ success: true, data: { ownerExists: true, googleEnabled: true } }),
      ),
    );
    renderRoute('/app/settings/security');

    expect(await screen.findByRole('button', { name: 'Unlink Google' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    expect(screen.getByText('Set a password first, so you can still sign in.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Set a password' })).toBeInTheDocument();
  });

  it('confirms an email change from the emailed link', async () => {
    let body: unknown;
    server.use(
      http.post(`${API}/me/email/confirm`, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({
          success: true,
          data: { me: { ...owner, email: 'new@example.com' } },
        });
      }),
    );
    renderRoute('/app/settings/confirm-email?token=tok-9');

    expect(await screen.findByText('Your email is now new@example.com.')).toBeInTheDocument();
    expect(body).toEqual({ token: 'tok-9' });
  });
});
