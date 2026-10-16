import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { API, failure } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server, signedOut } from '../../../test/server.ts';

/** Multi-user (2026-10-16): Settings → Security → Delete account. */
async function openDialog() {
  const view = renderRoute('/app/settings/security');
  await view.user.click(await screen.findByRole('button', { name: 'Delete account…' }));
  const dialog = await screen.findByRole('dialog', { name: 'Delete your account?' });
  return { ...view, dialog };
}

describe('delete account', () => {
  it('enables Delete only once the username is typed, then signs out to the home page', async () => {
    let body: unknown;
    server.use(
      http.post(`${API}/me/delete-account`, async ({ request }) => {
        body = await request.json();
        server.use(signedOut());
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const { user, dialog, router } = await openDialog();
    const confirm = within(dialog).getByRole('button', { name: 'Delete account' });

    expect(confirm).toBeDisabled();
    await user.type(within(dialog).getByLabelText(/type jane to confirm/i), 'jane');
    expect(confirm).toBeEnabled();
    await user.click(confirm);

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/');
    });
    expect(body).toEqual({ username: 'jane' });
  });

  it('explains that upcoming bookings must be cancelled first', async () => {
    server.use(
      http.post(`${API}/me/delete-account`, () =>
        HttpResponse.json(
          failure('ACCOUNT_HAS_UPCOMING_BOOKINGS', 'Cancel first', { upcoming: 2 }),
          { status: 409 },
        ),
      ),
    );
    const { user, dialog } = await openDialog();

    await user.type(within(dialog).getByLabelText(/type jane to confirm/i), 'jane');
    await user.click(within(dialog).getByRole('button', { name: 'Delete account' }));

    expect(await within(dialog).findByText(/2 upcoming bookings/)).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Open bookings' })).toHaveAttribute(
      'href',
      '/app/bookings',
    );
  });
});
