import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import * as React from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { axe } from 'vitest-axe';

import type { Me } from '@scheduler/shared';

import { Providers } from '../../../app/providers.tsx';
import { apiClient } from '../../../lib/api-client.ts';
import { createQueryClient } from '../../../lib/query-client.ts';
import { API, failure, ok, owner } from '../../../test/fixtures.ts';
import { server } from '../../../test/server.ts';

const PASSWORD = 'violet-teapot-orbit-42';
let attempts = 0;
let reauthBodies: unknown[] = [];

function serve(me: Me = owner) {
  attempts = 0;
  reauthBodies = [];
  server.use(
    http.get(`${API}/auth/me`, () => HttpResponse.json(ok({ me }))),
    http.post(`${API}/me/password`, () => {
      attempts += 1;
      return attempts === 1
        ? HttpResponse.json(failure('REAUTH_REQUIRED', 'Confirm it is you'), { status: 403 })
        : HttpResponse.json(ok({ changed: true }));
    }),
    http.post(`${API}/auth/reauth`, async ({ request }) => {
      const body = (await request.json()) as { password: string };
      reauthBodies.push(body);
      return body.password === PASSWORD
        ? HttpResponse.json(ok({ me }), { headers: { 'X-CSRF-Token': 'fresh' } })
        : HttpResponse.json(failure('INVALID_CREDENTIALS', 'Email or password is incorrect'), {
            status: 401,
          });
    }),
  );
}

/** A screen making one sensitive request, showing how it ended. */
function ChangePassword() {
  const [outcome, setOutcome] = React.useState('');
  return (
    <>
      <button
        type="button"
        onClick={() => {
          apiClient.post('/me/password', {}).then(
            () => {
              setOutcome('changed');
            },
            (error: unknown) => {
              setOutcome(error instanceof Error ? error.message : 'failed');
            },
          );
        }}
      >
        Change password
      </button>
      <p>{outcome}</p>
    </>
  );
}

function renderApp() {
  const user = userEvent.setup();
  const view = render(
    <Providers queryClient={createQueryClient()}>
      <ChangePassword />
    </Providers>,
  );
  return { user, ...view };
}

beforeEach(() => {
  apiClient.resetCsrf();
});

describe('re-auth dialog (Phase 8 M3)', () => {
  it('opens on REAUTH_REQUIRED and retries the change once the password is confirmed', async () => {
    serve();
    const { user } = renderApp();

    await user.click(screen.getByRole('button', { name: 'Change password' }));
    const dialog = await screen.findByRole('dialog', { name: 'Confirm it’s you' });
    await user.type(screen.getByLabelText('Password'), PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Confirm' }));

    expect(await screen.findByText('changed')).toBeInTheDocument();
    expect(dialog).not.toBeInTheDocument();
    expect(attempts).toBe(2);
    expect(reauthBodies).toEqual([{ password: PASSWORD }]);
  });

  it('keeps the dialog open with an error on a wrong password', async () => {
    serve();
    const { user } = renderApp();

    await user.click(screen.getByRole('button', { name: 'Change password' }));
    await user.type(await screen.findByLabelText('Password'), 'wrong-one');
    await user.click(screen.getByRole('button', { name: 'Confirm' }));

    expect(await screen.findByText('That password is not right.')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(attempts).toBe(1);
  });

  it('rejects the original change with a friendly message on cancel', async () => {
    serve();
    const { user } = renderApp();

    await user.click(screen.getByRole('button', { name: 'Change password' }));
    await user.click(await screen.findByRole('button', { name: 'Cancel' }));

    expect(await screen.findByText('Confirm it is you to make this change.')).toBeInTheDocument();
    expect(attempts).toBe(1);
  });

  it('offers Google to an owner without a password', async () => {
    serve({ ...owner, hasPassword: false, googleLinked: true });
    const { user } = renderApp();

    await user.click(screen.getByRole('button', { name: 'Change password' }));

    const google = await screen.findByRole('link', { name: 'Continue with Google' });
    expect(google.getAttribute('href')).toContain('/auth/google/start?intent=reauth');
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
  });

  it('is accessible (labelled dialog, labelled field)', async () => {
    serve();
    const { user } = renderApp();

    await user.click(screen.getByRole('button', { name: 'Change password' }));
    await screen.findByRole('dialog');

    await waitFor(async () => {
      expect((await axe(document.body)).violations).toEqual([]);
    });
  });
});
