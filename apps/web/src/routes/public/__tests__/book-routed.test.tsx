import { screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { API, ok, publicEventFixture } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';

/** Phase 13 M4: a booking reached through a routing form links back to its submission. */
vi.mock('../../../lib/clock.ts', () => ({ now: () => Date.UTC(2026, 9, 7, 12) }));

const SLOT = 'slot=2026-10-09T05:00:00Z&tz=Asia/Kolkata&duration=30';

let sent: Record<string, unknown>[] = [];

function serve() {
  sent = [];
  server.use(
    http.get(`${API}/public/jane/intro`, () => HttpResponse.json(ok(publicEventFixture()))),
    http.post(`${API}/public/bookings/jane/intro`, async ({ request }) => {
      sent.push((await request.json()) as Record<string, unknown>);
      return HttpResponse.json(
        ok({
          uid: 'bk_new',
          status: 'CONFIRMED',
          startUtc: '2026-10-09T05:00:00Z',
          endUtc: '2026-10-09T05:30:00Z',
          timeZone: 'Asia/Kolkata',
          title: 'Intro',
          location: { kind: 'google_meet', label: 'Google Meet', text: '', href: null },
          manageUrl: null,
          icsUrl: null,
          redirectUrl: null,
        }),
        { status: 201 },
      );
    }),
  );
}

beforeEach(() => {
  window.sessionStorage.clear();
});

describe('booking from a routing form', () => {
  it('prefills the answers and sends the routing token', async () => {
    serve();
    const { user } = renderRoute(
      `/jane/intro/book?${SLOT}&name=Sam+Lee&email=sam%40example.com&rs=opaque-token`,
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Name')).toHaveValue('Sam Lee');
    });
    expect(screen.getByLabelText('Email')).toHaveValue('sam@example.com');
    await user.click(screen.getByRole('button', { name: 'Book' }));

    await waitFor(() => {
      expect(sent[0]).toMatchObject({ routingToken: 'opaque-token' });
    });
  });

  it('sends no routing token for an ordinary booking', async () => {
    serve();
    const { user } = renderRoute(`/jane/intro/book?${SLOT}`);

    await user.type(await screen.findByLabelText('Name'), 'Sam Lee');
    await user.type(screen.getByLabelText('Email'), 'sam@example.com');
    await user.click(screen.getByRole('button', { name: 'Book' }));

    await waitFor(() => {
      expect(sent).toHaveLength(1);
    });
    expect(sent[0]).not.toHaveProperty('routingToken');
  });
});
