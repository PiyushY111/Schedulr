import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';

import type { PublicEventPage, SlotsResponse } from '@scheduler/shared';

import { API, failure, ok, publicEventFixture } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';

// Wednesday 2026-10-07 12:00 UTC. October 2026 starts on a Thursday.
vi.mock('../../../lib/clock.ts', () => ({ now: () => Date.UTC(2026, 9, 7, 12) }));

/** The same instants for every zone: only their wall-clock labels change. */
const OCTOBER = [
  { start: '2026-10-09T04:30:00Z', end: '2026-10-09T05:00:00Z' },
  { start: '2026-10-09T05:00:00Z', end: '2026-10-09T05:30:00Z' },
  { start: '2026-10-12T13:00:00Z', end: '2026-10-12T13:30:00Z' },
];

type SlotsFor = (query: URLSearchParams) => SlotsResponse['days'];

const october: SlotsFor = (query) =>
  query.get('from') === '2026-10-01'
    ? [
        { date: '2026-10-09', slots: OCTOBER.slice(0, 2) },
        { date: '2026-10-12', slots: OCTOBER.slice(2) },
      ]
    : [];

let slotRequests: URLSearchParams[] = [];
let holdRequests: { body: unknown; session: string | null }[] = [];

function serve({
  page = publicEventFixture(),
  days = october,
}: { page?: PublicEventPage; days?: SlotsFor } = {}) {
  slotRequests = [];
  holdRequests = [];
  server.use(
    http.get(`${API}/public/jane/intro`, () => HttpResponse.json(ok(page))),
    http.get(`${API}/public/jane/intro/slots`, ({ request }) => {
      const query = new URL(request.url).searchParams;
      slotRequests.push(query);
      return HttpResponse.json(
        ok({
          timeZone: query.get('tz'),
          duration: Number(query.get('duration')),
          days: days(query),
        }),
      );
    }),
    http.post(`${API}/public/holds`, async ({ request }) => {
      holdRequests.push({
        body: await request.json(),
        session: request.headers.get('X-Hold-Session'),
      });
      return HttpResponse.json(ok({ holdId: 'hold-1', expiresAt: '2026-10-07T12:10:00Z' }), {
        status: 201,
      });
    }),
  );
}

const day = (name: RegExp | string) => screen.findByRole('button', { name });
const focused = () => document.activeElement;

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  serve();
});

describe('event page /:username/:eventSlug', () => {
  it('shows the event, the month and which days have times', async () => {
    renderRoute('/jane/intro?tz=Asia/Kolkata');

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Intro call' }),
    ).toBeInTheDocument();
    expect(screen.getByText('A first chat.')).toBeInTheDocument();
    expect(screen.getByRole('grid', { name: 'October 2026' })).toBeInTheDocument();
    const friday = await day('Friday, October 9, 2026, 2 times available');
    expect(friday).not.toHaveAttribute('aria-disabled');
    expect(
      screen.getByRole('button', { name: 'Thursday, October 8, 2026, no times available' }),
    ).toHaveAttribute('aria-disabled', 'true');
    expect(slotRequests[0]?.toString()).toBe(
      'from=2026-10-01&to=2026-10-31&tz=Asia%2FKolkata&duration=30',
    );
  });

  it('moves focus with the arrow, Home/End and PageUp/PageDown keys, across months', async () => {
    const { user } = renderRoute('/jane/intro?tz=Asia/Kolkata');
    await user.click(await day(/^Friday, October 9, 2026/));

    await user.keyboard('{ArrowRight}');
    expect(focused()).toHaveAccessibleName(/^Saturday, October 10, 2026/);
    await user.keyboard('{Home}');
    expect(focused()).toHaveAccessibleName(/^Sunday, October 4, 2026/);
    await user.keyboard('{End}');
    expect(focused()).toHaveAccessibleName(/^Saturday, October 10, 2026/);
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}');
    expect(focused()).toHaveAccessibleName(/^Saturday, October 31, 2026/);

    await user.keyboard('{ArrowRight}');
    expect(await screen.findByRole('grid', { name: 'November 2026' })).toBeInTheDocument();
    await waitFor(() => {
      expect(focused()).toHaveAccessibleName(/^Sunday, November 1, 2026/);
    });
    expect(slotRequests.some((query) => query.get('from') === '2026-11-01')).toBe(true);

    await user.keyboard('{PageUp}');
    await waitFor(() => {
      expect(focused()).toHaveAccessibleName(/^Thursday, October 1, 2026/);
    });
    // Before the current month: the focus stays put.
    await user.keyboard('{ArrowUp}');
    expect(focused()).toHaveAccessibleName(/^Thursday, October 1, 2026/);
    await user.keyboard('{Shift>}{PageDown}{/Shift}');
    expect(await screen.findByRole('grid', { name: 'October 2027' })).toBeInTheDocument();
  });

  it('keeps one tab stop in the grid and selects with Enter, never a disabled day', async () => {
    const { user } = renderRoute('/jane/intro?tz=Asia/Kolkata&fmt=24');
    const grid = await screen.findByRole('grid', { name: 'October 2026' });
    await day(/^Friday, October 9, 2026/);

    const tabbable = within(grid)
      .getAllByRole('button')
      .filter((button) => button.tabIndex === 0);
    expect(tabbable).toHaveLength(1);

    tabbable[0]?.focus();
    await user.keyboard('{Home}{Enter}');
    expect(screen.queryByRole('list', { name: /Times on/ })).toBeNull();

    await user.click(await day(/^Friday, October 9, 2026/));
    const times = await screen.findByRole('list', { name: 'Times on Friday, October 9' });
    expect(
      within(times)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['10:00', '10:30']);
  });

  it('shows the times in the chosen zone', async () => {
    const { user } = renderRoute('/jane/intro?tz=America/New_York&date=2026-10-09&fmt=24');

    const times = await screen.findByRole('list', { name: 'Times on Friday, October 9' });
    expect(
      within(times)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['00:30', '01:00']);
    expect(screen.getByText(/America\/New_York \(GMT-04:00\)/)).toBeInTheDocument();

    await user.type(screen.getByRole('combobox', { name: 'Time zone' }), 'Kolkata{Enter}');

    await waitFor(() => {
      expect(
        within(screen.getByRole('list', { name: /Times on/ }))
          .getAllByRole('button')
          .map((b) => b.textContent),
      ).toEqual(['10:00', '10:30']);
    });
    expect(slotRequests.at(-1)?.get('tz')).toBe('Asia/Kolkata');
  });

  it('switches 12/24-hour labels and remembers the choice', async () => {
    const { user, router, unmount } = renderRoute('/jane/intro?tz=Asia/Kolkata&date=2026-10-09');

    expect(await screen.findByRole('button', { name: '10:00 AM' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '24h' }));

    expect(await screen.findByRole('button', { name: '10:00' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '24h' })).toHaveAttribute('aria-pressed', 'true');
    expect(router.state.location.search).toContain('fmt=24');
    unmount();

    renderRoute('/jane/intro?tz=Asia/Kolkata&date=2026-10-09');
    expect(await screen.findByRole('button', { name: '10:30' })).toBeInTheDocument();
  });

  it('preselects the date and time of a deep link', async () => {
    renderRoute(
      '/jane/intro?tz=Asia/Kolkata&date=2026-10-09&slot=2026-10-09T05:00:00Z&fmt=24&name=Ann',
    );

    expect(await screen.findByRole('button', { name: '10:30' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('button', { name: 'Next' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Friday, October 9, 2026/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('ignores invalid parameters', async () => {
    window.localStorage.setItem('tz', 'Asia/Kolkata');
    renderRoute(
      '/jane/intro?tz=Nowhere%2FZone&date=2026-13-45&duration=17&slot=garbage&fmt=7&month=2026-99',
    );

    expect(await screen.findByRole('grid', { name: 'October 2026' })).toBeInTheDocument();
    await waitFor(() => {
      expect(slotRequests[0]?.get('tz')).toBe('Asia/Kolkata');
    });
    expect(slotRequests[0]?.get('duration')).toBe('30');
    expect(screen.queryByRole('list', { name: /Times on/ })).toBeNull();
  });

  it('asks for slots of the chosen duration', async () => {
    const { user, router } = renderRoute('/jane/intro?tz=Asia/Kolkata');

    await user.click(await screen.findByRole('radio', { name: '60 min' }));

    await waitFor(() => {
      expect(slotRequests.at(-1)?.get('duration')).toBe('60');
    });
    expect(router.state.location.search).toContain('duration=60');
  });

  it('prefetches the next month when the next button is hovered', async () => {
    const { user } = renderRoute('/jane/intro?tz=Asia/Kolkata');
    await day(/^Friday, October 9, 2026/);

    await user.hover(screen.getByRole('button', { name: 'Next month' }));

    await waitFor(() => {
      expect(slotRequests.some((query) => query.get('from') === '2026-11-01')).toBe(true);
    });
  });

  it('jumps to the next month with times when this one has none', async () => {
    serve({
      days: (query) =>
        query.get('from') === '2026-12-01'
          ? [
              {
                date: '2026-12-03',
                slots: [{ start: '2026-12-03T04:30:00Z', end: '2026-12-03T05:00:00Z' }],
              },
            ]
          : [],
    });
    const { user } = renderRoute('/jane/intro?tz=Asia/Kolkata&fmt=24');

    await user.click(
      await screen.findByRole('button', { name: 'Jump to the next available date' }),
    );

    expect(await screen.findByRole('grid', { name: 'December 2026' })).toBeInTheDocument();
    expect(
      await screen.findByRole('list', { name: 'Times on Thursday, December 3' }),
    ).toBeInTheDocument();
  });

  it('during a vacation shows the banner and opens the month after it', async () => {
    serve({
      page: { ...publicEventFixture(), vacation: { until: '2026-10-31', message: null } },
    });
    renderRoute('/jane/intro?tz=Asia/Kolkata');

    const banner = await screen.findByRole('status');
    expect(banner).toHaveTextContent('Jane Doe is away until Saturday, October 31, 2026.');
    expect(banner).toHaveTextContent('Bookings open again from Sunday, November 1, 2026.');
    expect(await screen.findByRole('grid', { name: 'November 2026' })).toBeInTheDocument();
    expect(slotRequests[0]?.get('from')).toBe('2026-11-01');
  });

  it('keeps an explicit month during a vacation', async () => {
    serve({
      page: { ...publicEventFixture(), vacation: { until: '2026-11-03', message: null } },
    });
    renderRoute('/jane/intro?tz=Asia/Kolkata&month=2026-12');

    expect(await screen.findByRole('grid', { name: 'December 2026' })).toBeInTheDocument();
  });

  it('holds the time, then opens the form step', async () => {
    const { user, router } = renderRoute(
      '/jane/intro?tz=Asia/Kolkata&date=2026-10-09&fmt=24&name=Ann',
    );

    await user.click(await screen.findByRole('button', { name: '10:30' }));
    await user.click(screen.getByRole('button', { name: 'Next' }));

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/jane/intro/book');
    });
    const search = new URLSearchParams(router.state.location.search);
    expect(search.get('slot')).toBe('2026-10-09T05:00:00Z');
    expect(search.get('tz')).toBe('Asia/Kolkata');
    expect(search.get('duration')).toBe('30');
    expect(search.get('name')).toBe('Ann');
    expect(holdRequests).toEqual([
      {
        body: {
          username: 'jane',
          eventSlug: 'intro',
          startUtc: '2026-10-09T05:00:00Z',
          durationMin: 30,
        },
        session: expect.stringMatching(/^[0-9a-f-]{36}$/) as unknown,
      },
    ]);
  });

  it('says so and refreshes the times when someone else holds the slot', async () => {
    server.use(
      http.post(`${API}/public/holds`, () =>
        HttpResponse.json(failure('SLOT_HELD', 'Someone is booking this time'), { status: 409 }),
      ),
    );
    const { user } = renderRoute('/jane/intro?tz=Asia/Kolkata&date=2026-10-09&fmt=24');
    await user.click(await screen.findByRole('button', { name: '10:30' }));
    const before = slotRequests.length;

    await user.click(screen.getByRole('button', { name: 'Next' }));

    expect(
      await screen.findByText('That time was just taken. Please pick another.'),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(slotRequests.length).toBeGreaterThan(before);
    });
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Next' })).toBeNull();
    });
  });

  it('locks the zone of a fixed-zone event', async () => {
    serve({ page: publicEventFixture({ timeZone: { mode: 'FIXED', zone: 'Europe/Berlin' } }) });
    renderRoute('/jane/intro?tz=Asia/Kolkata');

    expect(await screen.findByText(/Times are shown in Europe\/Berlin/)).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Time zone' })).toBeNull();
    await waitFor(() => {
      expect(slotRequests[0]?.get('tz')).toBe('Europe/Berlin');
    });
  });

  it('offers a retry when the times fail to load', async () => {
    server.use(
      http.get(`${API}/public/jane/intro/slots`, () =>
        HttpResponse.json(failure('INTERNAL', 'boom'), { status: 500 }),
      ),
    );
    renderRoute('/jane/intro?tz=Asia/Kolkata');

    expect(await screen.findByText('Times could not be loaded.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('shows a 404 for an unknown event', async () => {
    server.use(
      http.get(`${API}/public/jane/nope`, () =>
        HttpResponse.json(failure('NOT_FOUND', 'Event not found'), { status: 404 }),
      ),
    );
    renderRoute('/jane/nope');

    expect(await screen.findByText('We can’t find that page')).toBeInTheDocument();
  });

  it('has no axe violations', async () => {
    const { container } = renderRoute('/jane/intro?tz=Asia/Kolkata&date=2026-10-09');
    await screen.findByRole('list', { name: /Times on/ });

    expect((await axe(container)).violations).toEqual([]);
  });
});

describe('group events (Phase 12)', () => {
  const groupPage = publicEventFixture({ seats: { limit: 10, showAttendees: true } });
  const withSeats: SlotsFor = (query) =>
    query.get('from') === '2026-10-01'
      ? [
          {
            date: '2026-10-09',
            slots: [
              { ...OCTOBER[0], seatsLeft: 3 } as SlotsResponse['days'][number]['slots'][number],
              { ...OCTOBER[1], seatsLeft: 1 } as SlotsResponse['days'][number]['slots'][number],
            ],
          },
        ]
      : [];

  beforeEach(() => {
    serve({ page: groupPage, days: withSeats });
    server.use(
      http.get(`${API}/public/jane/intro/attendees`, () =>
        HttpResponse.json(ok({ firstNames: ['Ann', 'Bob'] })),
      ),
    );
  });

  it('says it is a group and shows the seats left per time', async () => {
    renderRoute('/jane/intro?tz=Asia/Kolkata&date=2026-10-09&fmt=24');

    expect(await screen.findByText('Group session · up to 10 people')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /10:00.*3 seats left/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /10:30.*1 seat left/ })).toBeInTheDocument();
  });

  it('shows who already joined, then opens the form without holding the time', async () => {
    const { user, router } = renderRoute('/jane/intro?tz=Asia/Kolkata&date=2026-10-09&fmt=24');

    await user.click(await screen.findByRole('button', { name: /10:00/ }));
    expect(await screen.findByText('Ann, Bob')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Next' }));

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/jane/intro/book');
    });
    expect(holdRequests).toEqual([]);
  });
});

describe('approval events (Phase 12 M2)', () => {
  it('tells the invitee the host confirms each booking', async () => {
    serve({ page: publicEventFixture({ requiresApproval: true }) });
    renderRoute('/jane/intro?tz=Asia/Kolkata');

    expect(await screen.findByText(/Your request will be confirmed by/)).toBeInTheDocument();
  });
});
