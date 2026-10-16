import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';

import type { PollDetail, PollOptionAvailability, PollSummary } from '@scheduler/shared';

import { API, failure, ok } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';

vi.mock('../../../lib/clock.ts', () => ({ now: () => Date.UTC(2026, 9, 14, 12) }));

/** Phase 11 M5: the owner's poll page (results grid, availability, finalize) and the list tabs. */

const POLL = 'poll-1';

const detail = (overrides: Partial<PollDetail> = {}): PollDetail => ({
  id: POLL,
  title: 'Quarterly planning',
  status: 'OPEN',
  deadline: '2026-10-16T12:00:00Z',
  durationMin: 60,
  holdSlots: true,
  optionCount: 3,
  voterCount: 3,
  votedCount: 3,
  createdAt: '2026-10-10T09:00:00Z',
  finalizedOptionId: null,
  bookingUid: null,
  description: null,
  timeZone: 'UTC',
  location: null,
  showVoterNames: true,
  options: [
    // Score: a = 2×1 + 1 = 3; b = 2×1 + 1 = 3 (later, so a wins the tie); c = 0.
    {
      id: 'opt-a',
      startUtc: '2026-10-19T09:00:00Z',
      endUtc: '2026-10-19T10:00:00Z',
      position: 0,
      counts: { yes: 1, ifNeeded: 1, no: 1 },
    },
    {
      id: 'opt-b',
      startUtc: '2026-10-19T11:00:00Z',
      endUtc: '2026-10-19T12:00:00Z',
      position: 1,
      counts: { yes: 1, ifNeeded: 1, no: 1 },
    },
    {
      id: 'opt-c',
      startUtc: '2026-10-20T09:00:00Z',
      endUtc: '2026-10-20T10:00:00Z',
      position: 2,
      counts: { yes: 0, ifNeeded: 0, no: 3 },
    },
  ],
  voters: [
    {
      id: 'ann',
      name: 'Ann',
      email: 'ann@x.test',
      invited: true,
      votedAt: '2026-10-12T09:00:00Z',
      choices: { 'opt-a': 'YES', 'opt-b': 'NO', 'opt-c': 'NO' },
    },
    {
      id: 'ben',
      name: 'Ben',
      email: 'ben@x.test',
      invited: false,
      votedAt: '2026-10-12T10:00:00Z',
      choices: { 'opt-a': 'IF_NEEDED', 'opt-b': 'YES', 'opt-c': 'NO' },
    },
    {
      id: 'cat',
      name: 'Cat',
      email: 'cat@x.test',
      invited: false,
      votedAt: '2026-10-12T11:00:00Z',
      choices: { 'opt-a': 'NO', 'opt-b': 'IF_NEEDED', 'opt-c': 'NO' },
    },
  ],
  ...overrides,
});

const availability: PollOptionAvailability[] = [
  { optionId: 'opt-a', free: true, reason: null },
  { optionId: 'opt-b', free: false, reason: 'taken' },
  { optionId: 'opt-c', free: true, reason: null },
];

let finalized: unknown[] = [];

function serve(poll: PollDetail = detail()) {
  finalized = [];
  server.use(
    http.get(`${API}/polls/${POLL}`, () => HttpResponse.json(ok(poll))),
    http.get(`${API}/polls/${POLL}/availability`, () => HttpResponse.json(ok(availability))),
    http.post(`${API}/polls/${POLL}/finalize`, async ({ request }) => {
      finalized.push(await request.json());
      return HttpResponse.json(
        ok({
          poll: detail({ status: 'FINALIZED', finalizedOptionId: 'opt-a', bookingUid: 'bk_poll' }),
          booking: { uid: 'bk_poll' },
        }),
        { status: 201 },
      );
    }),
    http.get(`${API}/bookings/:uid`, () =>
      HttpResponse.json(failure('NOT_FOUND'), { status: 404 }),
    ),
    http.get(`${API}/bookings`, () =>
      HttpResponse.json({
        success: true,
        data: [],
        meta: { nextCursor: null, counts: { upcoming: 0, past: 0, cancelled: 0 } },
      }),
    ),
  );
}

beforeEach(() => {
  window.localStorage.clear();
  serve();
});

const grid = () => screen.getByRole('table', { name: 'Results' });

describe('poll results page (Phase 11 M5)', () => {
  it('shows every voter’s answer per time with text labels, counts and scores', async () => {
    renderRoute(`/app/polls/${POLL}`);

    expect(await screen.findByRole('heading', { name: 'Quarterly planning' })).toBeInTheDocument();
    const table = grid();
    const ann = within(table).getByRole('row', { name: /^Ann/ });
    expect(
      within(ann)
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    ).toEqual(['✓Yes', '✗No', '✗No']);
    const footer = within(table).getByRole('row', { name: /^Score/ });
    expect(
      within(footer)
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    ).toEqual(['3', '3', '0']);
  });

  it('highlights the best time (ties go to the earliest)', async () => {
    renderRoute(`/app/polls/${POLL}`);
    await screen.findByRole('heading', { name: 'Quarterly planning' });

    const headers = within(grid()).getAllByRole('columnheader');
    expect(headers.filter((header) => header.textContent.includes('Best'))).toHaveLength(1);
    expect(headers[1]?.textContent).toContain('Best');
  });

  it('shows whether each time is still free right now', async () => {
    renderRoute(`/app/polls/${POLL}`);
    await screen.findByRole('heading', { name: 'Quarterly planning' });

    await waitFor(() => {
      expect(within(grid()).getAllByText('Still free')).toHaveLength(2);
    });
    expect(within(grid()).getByText('Now busy')).toBeInTheDocument();
    expect(within(grid()).getAllByRole('button', { name: /^Finalize/ })[1]).toBeDisabled();
  });

  it('finalizes with yes and if-needed voters preselected, then opens the booking', async () => {
    const { user, router } = renderRoute(`/app/polls/${POLL}`);
    await screen.findByRole('heading', { name: 'Quarterly planning' });
    await waitFor(() => {
      expect(within(grid()).getAllByText('Still free')).toHaveLength(2);
    });

    const [finalizeA] = within(grid()).getAllByRole('button', { name: /^Finalize/ });
    if (finalizeA === undefined) throw new Error('expected a finalize button');
    await user.click(finalizeA);
    const dialog = await screen.findByRole('dialog', { name: /Book/ });

    expect(within(dialog).getByRole('checkbox', { name: /Ann/ })).toBeChecked();
    expect(within(dialog).getByRole('checkbox', { name: /Ben/ })).toBeChecked();
    expect(within(dialog).getByRole('checkbox', { name: /Cat/ })).not.toBeChecked();
    expect(
      within(dialog).getByText(/1 other voter gets a “time chosen” email/),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Book this time' }));

    await waitFor(() => {
      expect(router.state.location.search).toBe('?booking=bk_poll');
    });
    expect(finalized).toEqual([{ optionId: 'opt-a', attendeeVoterIds: ['ann', 'ben'] }]);
  });

  it('shows the chosen time instead of finalize buttons once finalized', async () => {
    serve(detail({ status: 'FINALIZED', finalizedOptionId: 'opt-a', bookingUid: 'bk_poll' }));
    renderRoute(`/app/polls/${POLL}`);

    expect(await screen.findByRole('link', { name: 'Open the booking' })).toHaveAttribute(
      'href',
      '/app/bookings?booking=bk_poll',
    );
    expect(screen.queryByRole('button', { name: /^Finalize/ })).not.toBeInTheDocument();
  });

  it('has no axe violations', async () => {
    const { container } = renderRoute(`/app/polls/${POLL}`);
    await screen.findByRole('heading', { name: 'Quarterly planning' });

    expect((await axe(container)).violations).toEqual([]);
  });
});

describe('polls list tabs (Phase 11 M5)', () => {
  const summary = (id: string, status: PollSummary['status']): PollSummary => ({
    id,
    title: `Poll ${id}`,
    status,
    deadline: '2026-10-16T12:00:00Z',
    durationMin: 60,
    holdSlots: false,
    optionCount: 3,
    voterCount: 2,
    votedCount: 1,
    createdAt: '2026-10-10T09:00:00Z',
  });

  it('filters by status and shows how long voting stays open', async () => {
    const asked: string[] = [];
    server.use(
      http.get(`${API}/links`, () => HttpResponse.json(ok({ items: [], nextCursor: null }))),
      http.get(`${API}/polls`, ({ request }) => {
        const status = new URL(request.url).searchParams.get('status') ?? '';
        asked.push(status);
        return HttpResponse.json(
          ok(status === 'CLOSED' ? [summary('b', 'CLOSED')] : [summary('a', 'OPEN')]),
        );
      }),
    );
    const { user } = renderRoute('/app/links');

    expect(await screen.findByRole('link', { name: 'Poll a' })).toHaveAttribute(
      'href',
      '/app/polls/a',
    );
    expect(screen.getByText(/closes in 2 days/)).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Closed' }));

    expect(await screen.findByRole('link', { name: 'Poll b' })).toBeInTheDocument();
    expect(asked).toContain('CLOSED');
  });
});
