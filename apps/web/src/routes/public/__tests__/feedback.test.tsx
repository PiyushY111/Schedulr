import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { axe } from 'vitest-axe';

import type { FeedbackPageView } from '@scheduler/shared';

import { API, failure, ok } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';

/** Phase 10 M3 (D3): the built-in feedback page behind the follow-up email. */
const TOKEN = 'f'.repeat(43);
const PATH = `/f/${TOKEN}`;

const page = (overrides: Partial<FeedbackPageView> = {}): FeedbackPageView => ({
  status: 'open',
  title: 'Intro call',
  hostName: 'Jane Doe',
  startUtc: '2026-10-06T09:00:00Z',
  endUtc: '2026-10-06T09:30:00Z',
  timeZone: 'Europe/London',
  ...overrides,
});

function serve(
  view: () => Response,
  submit: () => Response = () => HttpResponse.json(ok({ received: true }), { status: 201 }),
) {
  const bodies: unknown[] = [];
  server.use(
    http.get(`${API}/public/feedback/:token`, view),
    http.post(`${API}/public/feedback/:token`, async ({ request }) => {
      bodies.push(await request.json());
      return submit();
    }),
  );
  return bodies;
}

describe('feedback page /f/:token', () => {
  it('asks for a 1–5 rating and an optional comment, then thanks the invitee', async () => {
    const bodies = serve(() => HttpResponse.json(ok(page())));
    const { user } = renderRoute(PATH);

    expect(
      await screen.findByRole('heading', { name: 'How was Intro call with Jane Doe?' }),
    ).toBeInTheDocument();
    const rating = screen.getByRole('radiogroup', { name: 'Your rating' });
    expect(within(rating).getAllByRole('radio')).toHaveLength(5);
    await user.click(within(rating).getByRole('radio', { name: '4 out of 5' }));
    await user.type(screen.getByLabelText('Anything to add? (optional)'), 'Useful');
    await user.click(screen.getByRole('button', { name: 'Send feedback' }));

    expect(
      await screen.findByRole('heading', { name: 'Thanks for your feedback' }),
    ).toBeInTheDocument();
    expect(bodies).toEqual([{ rating: 4, comment: 'Useful' }]);
  });

  it('needs a rating before sending', async () => {
    const bodies = serve(() => HttpResponse.json(ok(page())));
    const { user } = renderRoute(PATH);
    await screen.findByRole('radiogroup', { name: 'Your rating' });

    await user.click(screen.getByRole('button', { name: 'Send feedback' }));

    expect(await screen.findByText('Choose a rating from 1 to 5')).toBeInTheDocument();
    expect(bodies).toEqual([]);
  });

  it('says thanks when feedback was already given (on load or on a second submit)', async () => {
    serve(() => HttpResponse.json(ok(page({ status: 'submitted' }))));
    renderRoute(PATH);
    expect(
      await screen.findByRole('heading', { name: 'Thanks, already received' }),
    ).toBeInTheDocument();
  });

  it('turns a 409 on submit into the same thanks', async () => {
    serve(
      () => HttpResponse.json(ok(page())),
      () => HttpResponse.json(failure('CONFLICT', 'already'), { status: 409 }),
    );
    const { user } = renderRoute(PATH);
    await user.click(await screen.findByRole('radio', { name: '5 out of 5' }));
    await user.click(screen.getByRole('button', { name: 'Send feedback' }));

    expect(
      await screen.findByRole('heading', { name: 'Thanks, already received' }),
    ).toBeInTheDocument();
  });

  it('explains an unknown and an expired link', async () => {
    serve(() => HttpResponse.json(failure('NOT_FOUND', 'x'), { status: 404 }));
    const unknown = renderRoute(PATH);
    expect(
      await screen.findByRole('heading', { name: 'This link is not valid' }),
    ).toBeInTheDocument();
    unknown.unmount();

    serve(() => HttpResponse.json(failure('TOKEN_INVALID', 'x'), { status: 410 }));
    renderRoute(PATH);
    expect(
      await screen.findByRole('heading', { name: 'This feedback link has expired' }),
    ).toBeInTheDocument();
  });

  it('has no accessibility violations', async () => {
    serve(() => HttpResponse.json(ok(page())));
    const { container } = renderRoute(PATH);
    await screen.findByRole('radiogroup', { name: 'Your rating' });

    await waitFor(async () => {
      expect((await axe(container)).violations).toEqual([]);
    });
  });
});
