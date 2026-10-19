import { screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { PublicQuestion, RescheduleRequestView } from '@scheduler/shared';

import { API, failure, ok, publicEventFixture } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';

/** Phase 10 M3 (D2): booking from the owner's "please pick a new time" email. */
vi.mock('../../../lib/clock.ts', () => ({ now: () => Date.UTC(2026, 9, 7, 12) }));

const TOKEN = 'r'.repeat(43);
const COMPANY: PublicQuestion = {
  id: '00000000-0000-4000-8000-000000000001',
  type: 'SHORT_TEXT',
  label: 'Company',
  helpText: null,
  options: [],
  required: true,
};
const BOOK = `/jane/intro/book?slot=2026-10-09T05:00:00Z&tz=Asia/Kolkata&duration=30&rescheduleRequest=${TOKEN}`;

const request: RescheduleRequestView = {
  username: 'jane',
  eventSlug: 'intro',
  name: 'Sam Lee',
  email: 'sam@example.com',
  answers: { [COMPANY.id]: 'Acme' },
  message: 'Something came up, sorry!',
};

let sent: Record<string, unknown>[] = [];

function serve(prefill: () => Response) {
  sent = [];
  server.use(
    http.get(`${API}/public/jane/intro`, () =>
      HttpResponse.json(ok(publicEventFixture({ questions: [COMPANY] }))),
    ),
    http.get(`${API}/public/reschedule-requests/:token`, prefill),
    http.post(`${API}/public/bookings/jane/intro`, async ({ request: req }) => {
      sent.push((await req.json()) as Record<string, unknown>);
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

describe('booking from a reschedule request', () => {
  it('prefills the invitee’s details, shows the owner’s note and sends the token', async () => {
    serve(() => HttpResponse.json(ok(request)));
    const { user } = renderRoute(BOOK);

    await waitFor(() => {
      expect(screen.getByLabelText('Name')).toHaveValue('Sam Lee');
    });
    expect(screen.getByLabelText('Email')).toHaveValue('sam@example.com');
    expect(screen.getByLabelText(/^Company/)).toHaveValue('Acme');
    expect(screen.getByText(/Something came up, sorry!/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Book' }));

    await waitFor(() => {
      expect(sent[0]).toMatchObject({ rescheduleRequestToken: TOKEN });
    });
  });

  it('still books normally when the link has expired', async () => {
    serve(() => HttpResponse.json(failure('NOT_FOUND', 'Gone'), { status: 404 }));
    const { user } = renderRoute(BOOK);

    expect(await screen.findByText(/link to pick a new time has expired/i)).toBeInTheDocument();
    await user.type(screen.getByLabelText('Name'), 'Sam Lee');
    await user.type(screen.getByLabelText('Email'), 'sam@example.com');
    await user.type(screen.getByLabelText(/^Company/), 'Acme');
    await user.click(screen.getByRole('button', { name: 'Book' }));

    await waitFor(() => {
      expect(sent).toHaveLength(1);
    });
    expect(sent[0]).not.toHaveProperty('rescheduleRequestToken');
  });
});
