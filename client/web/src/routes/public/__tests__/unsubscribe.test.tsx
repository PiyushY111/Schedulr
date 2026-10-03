import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { axe } from 'vitest-axe';

import { API, failure, ok } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';

const TOKEN = 'eyJ2IjoxfQ.c2ln';
const VIEW = { email: 's***@example.org', scope: 'REMINDER' };

function serve({ valid = true } = {}) {
  let posted = 0;
  server.use(
    http.get(`${API}/email/unsubscribe/:token`, () =>
      valid
        ? HttpResponse.json(ok(VIEW))
        : HttpResponse.json(failure('NOT_FOUND', 'Not found'), { status: 404 }),
    ),
    http.post(`${API}/email/unsubscribe/:token`, () => {
      posted += 1;
      return HttpResponse.json(ok({ ...VIEW, unsubscribed: true }));
    }),
  );
  return { posted: () => posted };
}

describe('/unsubscribe/:token', () => {
  it('asks to confirm with the masked address, then unsubscribes from reminders only', async () => {
    const api = serve();
    const user = userEvent.setup();
    renderRoute(`/unsubscribe/${TOKEN}`);

    expect(
      await screen.findByRole('heading', { name: 'Stop meeting reminders?' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/s\*\*\*@example\.org will stop getting reminder emails/),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Unsubscribe from reminders' }));

    expect(await screen.findByRole('heading', { name: "You're unsubscribed" })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(
      'Booking confirmations and changes still arrive',
    );
    expect(api.posted()).toBe(1);
  });

  it('explains an invalid link', async () => {
    serve({ valid: false });
    renderRoute('/unsubscribe/forged');

    expect(
      await screen.findByRole('heading', { name: 'This link is not valid' }),
    ).toBeInTheDocument();
  });

  it('has no axe violations', async () => {
    serve();
    const { container } = renderRoute(`/unsubscribe/${TOKEN}`);
    await screen.findByRole('heading', { name: 'Stop meeting reminders?' });

    expect((await axe(container)).violations).toEqual([]);
  });
});
