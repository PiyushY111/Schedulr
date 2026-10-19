import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';

import type { ManageView, SeriesView } from '@scheduler/shared';

import { API, ok } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';

/** Phase 13 M5: the invitee's series on their manage page. */
vi.mock('../../../lib/clock.ts', () => ({ now: () => Date.UTC(2026, 9, 7, 12) }));

const TOKEN = 'tok_manage_series_123';
const WEEKS = ['2026-10-09', '2026-10-16', '2026-10-23'];

const series = (overrides: Partial<SeriesView> = {}): SeriesView => ({
  freq: 'WEEKLY',
  count: 3,
  timeZone: 'UTC',
  status: 'ACTIVE',
  upcoming: 3,
  occurrences: WEEKS.map((date, index) => ({
    index,
    uid: `bk_${String(index)}`,
    startUtc: `${date}T05:00:00Z`,
    endUtc: `${date}T05:30:00Z`,
    status: 'CONFIRMED',
    moved: false,
  })),
  ...overrides,
});

const view = (overrides: Partial<ManageView> = {}): ManageView => ({
  uid: 'bk_0',
  status: 'CONFIRMED',
  title: 'Weekly sync',
  startUtc: '2026-10-09T05:00:00Z',
  endUtc: '2026-10-09T05:30:00Z',
  timeZone: 'Asia/Kolkata',
  durationMin: 30,
  durations: [30],
  hostName: 'Jane Doe',
  username: 'jane',
  eventSlug: 'sync',
  bookAgainPath: '/jane/sync',
  location: { kind: 'google_meet', label: 'Google Meet', text: 'Google Meet', href: null },
  cancelReason: null,
  canReschedule: true,
  canCancel: true,
  rescheduleBlockedBy: null,
  cancelBlockedBy: null,
  series: series(),
  ...overrides,
});

let posts: unknown[] = [];

function serve(current = view()) {
  posts = [];
  server.use(
    http.get(`${API}/public/manage/${TOKEN}`, () => HttpResponse.json(ok(current))),
    http.post(`${API}/public/manage/${TOKEN}/series/cancel`, async ({ request }) => {
      const body = (await request.json()) as { scope: string; uid?: string };
      posts.push(body);
      const occurrences = (current.series?.occurrences ?? []).map((occurrence) =>
        body.scope === 'future' || occurrence.uid === body.uid
          ? { ...occurrence, status: 'CANCELLED' as const }
          : occurrence,
      );
      return HttpResponse.json(
        ok({
          ...current,
          series: series({
            occurrences,
            upcoming: occurrences.filter((o) => o.status === 'CONFIRMED').length,
          }),
        }),
      );
    }),
  );
}

beforeEach(() => {
  serve();
});

describe('a series on the manage page', () => {
  it('lists every date and marks this booking’s', async () => {
    const { container } = renderRoute(`/manage/${TOKEN}`);

    const panel = await screen.findByRole('region', { name: 'Weekly, 3 meetings' });
    const [first, ...rest] = within(panel).getAllByRole('listitem');
    expect(rest).toHaveLength(2);
    expect(first).toHaveTextContent('This booking');
    expect((await axe(container)).violations).toEqual([]);
  });

  it('cancels one other date', async () => {
    const { user } = renderRoute(`/manage/${TOKEN}`);

    await user.click(
      await screen.findByRole('button', { name: 'Cancel Friday, October 16, 2026' }),
    );
    await user.click(screen.getByRole('button', { name: 'Cancel meeting' }));

    await waitFor(() => {
      expect(posts).toEqual([{ scope: 'one', uid: 'bk_1' }]);
    });
    expect(await screen.findByText('Cancelled')).toBeInTheDocument();
  });

  it('cancels every future date at once, with a reason', async () => {
    const { user } = renderRoute(`/manage/${TOKEN}`);

    await user.click(await screen.findByRole('button', { name: 'Cancel all future meetings' }));
    expect(
      screen.getByRole('alertdialog', { name: 'Cancel 3 future meetings?' }),
    ).toBeInTheDocument();
    await user.type(screen.getByLabelText(/Reason/), 'Project ended');
    await user.click(screen.getByRole('button', { name: 'Cancel future meetings' }));

    await waitFor(() => {
      expect(posts).toEqual([{ scope: 'future', reason: 'Project ended' }]);
    });
    await waitFor(() => {
      expect(
        screen.queryByRole('button', { name: 'Cancel all future meetings' }),
      ).not.toBeInTheDocument();
    });
  });

  it('shows a moved date where it is now', async () => {
    const moved = series();
    moved.occurrences = moved.occurrences.map((occurrence) =>
      occurrence.index === 2
        ? {
            ...occurrence,
            startUtc: '2026-10-24T09:00:00Z',
            endUtc: '2026-10-24T09:30:00Z',
            moved: true,
          }
        : occurrence,
    );
    serve(view({ series: moved }));

    renderRoute(`/manage/${TOKEN}`);

    const panel = await screen.findByRole('region', { name: 'Weekly, 3 meetings' });
    expect(within(panel).getByText('Moved')).toBeInTheDocument();
    expect(within(panel).getByText(/Saturday, October 24, 2026/)).toBeInTheDocument();
  });
});
