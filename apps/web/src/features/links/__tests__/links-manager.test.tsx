import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';

import type { LinksPage, SingleUseLinkView } from '@scheduler/shared';

import { API, eventTypeFixture, failure, ok } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';

const PATH = '/app/links';

const link = (overrides: Partial<SingleUseLinkView> = {}): SingleUseLinkView => ({
  id: 'link-1',
  kind: 'SINGLE_USE',
  windows: null,
  eventTypeId: 'event-1',
  eventTitle: 'Intro call',
  label: 'Priya',
  state: 'active',
  dateFrom: null,
  dateTo: null,
  expiresAt: null,
  usedAt: null,
  revokedAt: null,
  createdAt: '2026-10-10T09:00:00Z',
  booking: null,
  ...overrides,
});

/** Answers each tab with its own rows; records the states asked for. */
function serve(byState: Partial<Record<SingleUseLinkView['state'], SingleUseLinkView[]>>) {
  const asked: string[] = [];
  server.use(
    http.get(`${API}/links`, ({ request }) => {
      const state = new URL(request.url).searchParams.get('state') ?? '';
      asked.push(state);
      const page: LinksPage = {
        items: byState[state as SingleUseLinkView['state']] ?? [],
        nextCursor: null,
      };
      return HttpResponse.json(ok(page));
    }),
    http.get(`${API}/event-types`, () =>
      HttpResponse.json(ok([eventTypeFixture({ id: 'event-1', title: 'Intro call' })])),
    ),
  );
  return asked;
}

const rows = () => within(screen.getByRole('list', { name: 'Links' })).getAllByRole('listitem');

describe('links manager (Phase 11 M2)', () => {
  it('shows active links first, with their event and label', async () => {
    serve({ active: [link()] });
    renderRoute(PATH);

    expect(await screen.findByText('Priya')).toBeInTheDocument();
    expect(within(rows()[0] ?? document.body).getByText('Intro call')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Active', selected: true })).toBeInTheDocument();
  });

  it('switches tabs, and a used link opens its booking', async () => {
    const asked = serve({
      active: [link()],
      used: [link({ id: 'link-2', state: 'used', label: 'Sam', booking: { uid: 'bk_1' } })],
    });
    const { user } = renderRoute(PATH);
    await screen.findByText('Priya');

    await user.click(screen.getByRole('tab', { name: 'Used' }));

    const booking = await screen.findByRole('link', { name: 'View booking for Sam' });
    expect(booking).toHaveAttribute('href', '/app/bookings?booking=bk_1');
    expect(asked).toContain('used');
    expect(screen.queryByRole('button', { name: /Revoke/ })).not.toBeInTheDocument();
  });

  it('copies an active link from the server', async () => {
    serve({ active: [link()] });
    server.use(
      http.get(`${API}/links/link-1/url`, () =>
        HttpResponse.json(ok({ url: 'https://cal.test/l/abc' })),
      ),
    );
    const { user } = renderRoute(PATH);
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();

    await user.click(await screen.findByRole('button', { name: 'Copy link for Priya' }));

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith('https://cal.test/l/abc');
    });
  });

  it('revokes only after confirming', async () => {
    serve({ active: [link()] });
    const revoked = vi.fn();
    server.use(
      http.post(`${API}/links/link-1/revoke`, () => {
        revoked();
        return HttpResponse.json(ok(link({ state: 'revoked' })));
      }),
    );
    const { user } = renderRoute(PATH);

    await user.click(await screen.findByRole('button', { name: 'Revoke link for Priya' }));
    expect(revoked).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Revoke link' }));

    await waitFor(() => {
      expect(revoked).toHaveBeenCalledTimes(1);
    });
  });

  it('creates a link for a chosen event and shows its URL', async () => {
    serve({ active: [] });
    let body: unknown;
    server.use(
      http.post(`${API}/links`, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(
          ok({ ...link({ label: 'For Sam' }), url: 'https://cal.test/l/new' }),
          { status: 201 },
        );
      }),
    );
    const { user } = renderRoute(PATH);
    vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();

    await user.click(await screen.findByRole('button', { name: 'New link' }));
    await user.type(screen.getByLabelText('Label (optional)'), 'For Sam');
    await user.click(screen.getByRole('button', { name: 'Create link' }));

    expect(await screen.findByDisplayValue('https://cal.test/l/new')).toBeInTheDocument();
    expect(body).toEqual({ eventTypeId: 'event-1', label: 'For Sam' });
  });

  it('shows field errors from the server', async () => {
    serve({ active: [] });
    server.use(
      http.post(`${API}/links`, () =>
        HttpResponse.json(
          failure('VALIDATION_FAILED', 'Invalid request', {
            body: {
              formErrors: [],
              fieldErrors: { dateTo: ['The last day has already passed'] },
              issues: [{ path: ['dateTo'], message: 'The last day has already passed' }],
            },
          }),
          { status: 400 },
        ),
      ),
    );
    const { user } = renderRoute(PATH);

    await user.click(await screen.findByRole('button', { name: 'New link' }));
    await user.click(screen.getByRole('button', { name: 'Create link' }));

    expect(await screen.findByText('The last day has already passed')).toBeInTheDocument();
  });

  it('has no detectable accessibility violations', async () => {
    serve({ active: [link()] });
    const { container } = renderRoute(PATH);
    await screen.findByText('Priya');

    expect((await axe(container)).violations).toEqual([]);
  });
});

describe('create a link from the event list (Phase 11 M2)', () => {
  it('opens the dialog with that event chosen', async () => {
    serve({ active: [] });
    server.use(
      http.get(`${API}/event-types`, () =>
        HttpResponse.json(
          ok([
            eventTypeFixture({ id: 'event-0', title: 'Coffee', position: 0 }),
            eventTypeFixture({ id: 'event-1', title: 'Intro call', position: 1 }),
          ]),
        ),
      ),
    );
    const { user } = renderRoute('/app/event-types');

    await user.click(await screen.findByRole('button', { name: 'More actions for Intro call' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Create single-use link' }));

    expect(await screen.findByRole('dialog', { name: 'New single-use link' })).toBeInTheDocument();
    expect(screen.getByLabelText('Event type')).toHaveValue('event-1');
  });
});
