import { screen, waitFor, within } from '@testing-library/react';
import { delay, http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';

import type { CalendarItem, CalendarResponse } from '@scheduler/shared';

import {
  API,
  eventTypeFixture,
  failure,
  ok,
  owner,
  publicEventFixture,
} from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';

/** Wednesday 10 March 2027, 12:00 in New York: the week of the spring-forward change. */
vi.mock('../../../lib/clock.ts', () => ({ now: () => Date.UTC(2027, 2, 10, 17) }));

const NEW_YORK_OWNER = { ...owner, timeZone: 'America/New_York' };
const WEEK = '/app/calendar?view=week&date=2027-03-10';

const booking = (id: string, title: string, startUtc: string, endUtc: string): CalendarItem => ({
  kind: 'booking',
  id,
  startUtc,
  endUtc,
  title,
  status: 'CONFIRMED',
  eventTypeColor: '#2563eb',
  meetingUrl: null,
  location: { kind: 'google_meet', label: 'Google Meet', text: '', href: null },
  needsAttention: null,
});

const response = (items: CalendarItem[]): CalendarResponse => ({
  items,
  meta: {
    pausedAt: null,
    calendars: [
      { calendarId: 'c1', name: 'Work', status: 'OK', lastSyncedAt: '2027-03-10T16:59:55Z' },
    ],
    lastSyncedAt: '2027-03-10T16:59:55Z',
    canBlock: true,
  },
});

function serve(items: CalendarItem[] = []) {
  server.use(
    http.get(`${API}/auth/me`, () => HttpResponse.json(ok({ me: NEW_YORK_OWNER }))),
    http.get(`${API}/calendar`, () => HttpResponse.json(ok(response(items)))),
  );
}

async function openWeek(items: CalendarItem[] = []) {
  serve(items);
  const view = renderRoute(WEEK);
  await screen.findByRole('grid', { name: /Week of/ });
  return view;
}

describe('week view', () => {
  it('puts 10:00 items on the same rows either side of the DST change', async () => {
    await openWeek([
      // Saturday 13 March, 10:00 EST.
      booking('b1', 'Intro call · Asha', '2027-03-13T15:00:00Z', '2027-03-13T15:30:00Z'),
      // Sunday 14 March, 10:00 EDT (the clocks went forward that night).
      booking('b2', 'Deep dive · Ben', '2027-03-14T14:00:00Z', '2027-03-14T14:30:00Z'),
    ]);

    const saturday = screen.getByRole('button', { name: 'Intro call · Asha, 10:00 to 10:30' });
    const sunday = screen.getByRole('button', { name: 'Deep dive · Ben, 10:00 to 10:30' });

    expect(saturday).toHaveAttribute('data-column', '5');
    expect(sunday).toHaveAttribute('data-column', '6');
    expect(saturday).toHaveAttribute('data-rows', '40-42');
    expect(sunday).toHaveAttribute('data-rows', '40-42');
    // Sunday has no 02:00 cell; Saturday does.
    expect(
      screen.getByRole('gridcell', { name: 'Sun, Mar 14, 02:00, skipped (clocks change)' }),
    ).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('gridcell', { name: 'Sat, Mar 13, 02:00' })).not.toHaveAttribute(
      'aria-disabled',
    );
  });

  it('shows all-day items in the all-day lane and syncs with the URL', async () => {
    const { user, router } = await openWeek([
      { kind: 'holiday', date: '2027-03-08', name: 'Test Day' },
    ]);

    expect(screen.getByRole('note', { name: 'Test Day, all day' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Next week' }));
    expect(router.state.location.search).toContain('date=2027-03-17');
  });

  it('moves between cells with the arrow keys and opens the popover with Enter', async () => {
    const { user } = await openWeek();
    const cell = screen.getByRole('gridcell', { name: 'Mon, Mar 8, 08:00' });

    cell.focus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('gridcell', { name: 'Mon, Mar 8, 08:15' })).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('gridcell', { name: 'Tue, Mar 9, 08:15' })).toHaveFocus();
    await user.keyboard('{Enter}');

    const popover = await screen.findByRole('dialog', { name: /08:15/ });
    expect(within(popover).getByRole('button', { name: 'Block this time' })).toBeInTheDocument();
  });

  it('has no axe violations', async () => {
    const { container } = await openWeek([
      booking('b1', 'Intro call · Asha', '2027-03-09T15:00:00Z', '2027-03-09T15:30:00Z'),
    ]);

    expect((await axe(container)).violations).toEqual([]);
  });
});

describe('blocking time', () => {
  it('shows the block at once, while Google is still saving it', async () => {
    const posts: unknown[] = [];
    serve();
    server.use(
      http.post(`${API}/calendar/blocks`, async ({ request }) => {
        posts.push(await request.json());
        await delay(300);
        return HttpResponse.json(
          ok({
            created: true,
            block: {
              kind: 'block',
              id: 'blk-1',
              startUtc: '2027-03-09T15:00:00Z',
              endUtc: '2027-03-09T15:30:00Z',
              externalEventId: 'blk1',
            },
          }),
          { status: 201 },
        );
      }),
    );
    const { user } = renderRoute(WEEK);
    await user.click(await screen.findByRole('gridcell', { name: 'Tue, Mar 9, 10:00' }));
    await user.click(await screen.findByRole('button', { name: 'Block this time' }));

    expect(
      await screen.findByRole('button', { name: 'Blocked, 10:00 to 10:30, saving' }),
    ).toBeInTheDocument();
    expect(posts).toEqual([{ startUtc: '2027-03-09T15:00:00Z', endUtc: '2027-03-09T15:30:00Z' }]);
  });

  it('takes the block back off and explains when there is no destination calendar', async () => {
    serve();
    server.use(
      http.post(`${API}/calendar/blocks`, async () => {
        await delay(100);
        return HttpResponse.json(
          failure(
            'CONFLICT',
            'Connect Google Calendar and choose a calendar for new events in Integrations to block time',
          ),
          { status: 409 },
        );
      }),
    );
    const { user } = renderRoute(WEEK);
    await user.click(await screen.findByRole('gridcell', { name: 'Tue, Mar 9, 10:00' }));
    await user.click(await screen.findByRole('button', { name: 'Block this time' }));

    expect(await screen.findByText(/choose a calendar for new events/)).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /^Blocked/ })).not.toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: 'Open Integrations' })).toBeInTheDocument();
  });
});

describe('month view', () => {
  it('shows three chips per day and the rest behind "+N more"', async () => {
    const items = [9, 10, 11, 12, 13].map((hour) =>
      booking(
        `m${String(hour)}`,
        `Meeting ${String(hour)}`,
        `2027-03-09T${String(hour + 5)}:00:00Z`,
        `2027-03-09T${String(hour + 5)}:30:00Z`,
      ),
    );
    serve(items);
    const { user } = renderRoute('/app/calendar?view=month&date=2027-03-10');

    const more = await screen.findByRole('button', { name: /2 more on Tuesday, March 9, 2027/ });
    await user.click(more);

    const list = await screen.findByRole('dialog', { name: /Everything on Tuesday, March 9/ });
    expect(within(list).getAllByRole('button', { name: /^Meeting/ })).toHaveLength(5);
  });
});

describe('booking someone', () => {
  function serveBooking(answers: (() => Response)[]) {
    const posts: Record<string, unknown>[] = [];
    serve();
    server.use(
      http.get(`${API}/event-types`, () =>
        HttpResponse.json(ok([eventTypeFixture({ slug: 'intro', title: 'Intro call' })])),
      ),
      http.get(`${API}/public/jane/intro`, () => HttpResponse.json(ok(publicEventFixture()))),
      http.post(`${API}/bookings`, async ({ request }) => {
        posts.push((await request.json()) as Record<string, unknown>);
        const answer = answers[posts.length - 1] ?? answers.at(-1);
        return answer ? answer() : HttpResponse.json(ok({}), { status: 201 });
      }),
    );
    return posts;
  }

  async function openDialog() {
    const view = renderRoute(WEEK);
    await view.user.click(await screen.findByRole('gridcell', { name: 'Tue, Mar 9, 10:00' }));
    await view.user.click(await screen.findByRole('button', { name: 'Book someone' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Book someone' }));
    await dialog.findByLabelText('Invitee name');
    return { ...view, dialog };
  }

  it('validates with the shared booking schema before sending', async () => {
    const posts = serveBooking([]);
    const { user, dialog } = await openDialog();

    await user.click(dialog.getByRole('button', { name: 'Book' }));

    expect(await dialog.findAllByText(/./, { selector: '.text-destructive' })).not.toHaveLength(0);
    expect(posts).toEqual([]);
  });

  it('offers "Book anyway" when a rule refuses, and sends override: true', async () => {
    const posts = serveBooking([
      () =>
        HttpResponse.json(
          failure('SLOT_UNAVAILABLE', 'This time breaks one of your scheduling rules', {
            overridable: true,
            reason: 'GLOBAL_RULE',
            rule: 'MAX_MEETINGS_PER_DAY',
          }),
          { status: 409 },
        ),
      () => HttpResponse.json(ok({ uid: 'bk_1' }), { status: 201 }),
    ]);
    const { user, dialog } = await openDialog();

    await user.type(dialog.getByLabelText('Invitee name'), 'Asha Rao');
    await user.type(dialog.getByLabelText('Invitee email'), 'asha@example.com');
    await user.click(dialog.getByRole('button', { name: 'Book' }));
    await user.click(await dialog.findByRole('button', { name: 'Book anyway' }));

    await waitFor(() => {
      expect(posts).toHaveLength(2);
    });
    expect(posts[0]).toMatchObject({
      startUtc: '2027-03-09T15:00:00Z',
      timeZone: 'America/New_York',
      form: { name: 'Asha Rao', email: 'asha@example.com' },
    });
    expect(posts[0]).not.toHaveProperty('override');
    expect(posts[1]).toMatchObject({ override: true });
  });
});
