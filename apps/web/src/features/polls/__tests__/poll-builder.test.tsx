import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';

import type { CreatedPoll, SlotsResponse } from '@scheduler/shared';

import { API, failure, ok } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';

/** Wednesday 2026-10-14 12:00 UTC; the owner fixture is in Asia/Kolkata (UTC+5:30). */
vi.mock('../../../lib/clock.ts', () => ({ now: () => Date.UTC(2026, 9, 14, 12) }));

/** Phase 11 M4: "New poll" on the Links page. */

/** Voting closes tomorrow 18:00 Kolkata (12:30Z) by default: times start from 13:30Z. */
const TOO_EARLY = '2026-10-15T13:00:00Z';
const PICKS = ['2026-10-16T04:30:00Z', '2026-10-16T05:30:00Z', '2026-10-16T08:30:00Z'];

const slots = (query: URLSearchParams): SlotsResponse => ({
  timeZone: query.get('tz') ?? 'UTC',
  duration: Number(query.get('duration')),
  days:
    query.get('from') === '2026-10-15'
      ? [
          { date: '2026-10-15', slots: [{ start: TOO_EARLY, end: '2026-10-15T13:30:00Z' }] },
          {
            date: '2026-10-16',
            slots: PICKS.map((start) => ({ start, end: start.replace(':30:00Z', ':59:00Z') })),
          },
        ]
      : [],
});

const created = (): CreatedPoll => ({
  id: 'poll-1',
  title: 'Quarterly planning',
  status: 'OPEN',
  deadline: '2026-10-15T12:30:00Z',
  durationMin: 30,
  holdSlots: false,
  optionCount: 3,
  voterCount: 0,
  votedCount: 0,
  createdAt: '2026-10-14T12:00:00Z',
  finalizedOptionId: null,
  bookingUid: null,
  description: null,
  timeZone: 'Asia/Kolkata',
  location: null,
  showVoterNames: true,
  options: [],
  voters: [],
  url: 'https://cal.test/p/poll',
});

function serve(respond: () => Response = () => HttpResponse.json(ok(created()), { status: 201 })) {
  const bodies: unknown[] = [];
  const slotQueries: URLSearchParams[] = [];
  server.use(
    http.get(`${API}/links`, () => HttpResponse.json(ok({ items: [], nextCursor: null }))),
    http.get(`${API}/polls/slots`, ({ request }) => {
      const query = new URL(request.url).searchParams;
      slotQueries.push(query);
      return HttpResponse.json(ok(slots(query)));
    }),
    http.post(`${API}/polls`, async ({ request }) => {
      bodies.push(await request.json());
      return respond();
    }),
  );
  return { bodies, slotQueries };
}

async function openBuilder() {
  const view = renderRoute('/app/links');
  vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  await view.user.click(await screen.findByRole('button', { name: 'New poll' }));
  const dialog = await screen.findByRole('dialog', { name: 'New poll' });
  return { ...view, dialog };
}

async function toTimes(user: Awaited<ReturnType<typeof openBuilder>>['user'], dialog: HTMLElement) {
  await user.type(within(dialog).getByLabelText('Title'), 'Quarterly planning');
  await user.click(within(dialog).getByRole('button', { name: 'Next' }));
  expect(await within(dialog).findByText(/Your free 30-minute times/)).toBeInTheDocument();
}

async function pickAll(user: Awaited<ReturnType<typeof openBuilder>>['user'], dialog: HTMLElement) {
  for (const button of await within(dialog).findAllByRole('button', {
    name: /^Offer .*(10:00|11:00|14:00)$/,
  }))
    await user.click(button);
}

describe('poll builder (Phase 11 M4)', () => {
  it('offers the owner’s free times for the duration, from the deadline’s day', async () => {
    const { slotQueries } = serve();
    const { user, dialog } = await openBuilder();

    await toTimes(user, dialog);

    await waitFor(() => {
      expect(slotQueries.at(-1)?.get('from')).toBe('2026-10-15');
    });
    expect(slotQueries.at(-1)?.get('duration')).toBe('30');
    expect(slotQueries.at(-1)?.get('tz')).toBe('Asia/Kolkata');
    expect(await within(dialog).findByRole('button', { name: /^Offer .*18:30$/ })).toBeDisabled();
  });

  it('needs three times before moving on, then creates the poll and shows its link', async () => {
    const { bodies } = serve();
    const { user, dialog } = await openBuilder();
    await toTimes(user, dialog);

    expect(within(dialog).getByRole('button', { name: 'Next' })).toBeDisabled();
    await pickAll(user, dialog);
    expect(within(dialog).getByText('Selected: 3 of 10')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Next' }));
    await user.click(within(dialog).getByRole('button', { name: 'Next' }));
    await user.click(within(dialog).getByRole('button', { name: 'Create poll' }));

    expect(await screen.findByDisplayValue('https://cal.test/p/poll')).toBeInTheDocument();
    expect(bodies[0]).toMatchObject({
      title: 'Quarterly planning',
      durationMin: 30,
      timeZone: 'Asia/Kolkata',
      deadline: '2026-10-15T12:30:00Z',
      holdSlots: false,
      options: PICKS.map((startUtc) => ({ startUtc })),
      invitees: [],
    });
  });

  it('goes back to the times and marks the ones that were taken meanwhile', async () => {
    serve(() =>
      HttpResponse.json(
        failure('SLOT_UNAVAILABLE', 'Some of these times are not free', {
          unavailable: [{ startUtc: PICKS[1], reason: 'taken' }],
        }),
        { status: 409 },
      ),
    );
    const { user, dialog } = await openBuilder();
    await toTimes(user, dialog);
    await pickAll(user, dialog);
    await user.click(within(dialog).getByRole('button', { name: 'Next' }));
    await user.click(within(dialog).getByRole('button', { name: 'Next' }));
    await user.click(within(dialog).getByRole('button', { name: 'Create poll' }));

    expect(await within(dialog).findByText(/not free any more/)).toBeInTheDocument();
    expect(within(dialog).getByText('(not free right now)')).toBeInTheDocument();
  });

  it('removes a pick from the selected list', async () => {
    serve();
    const { user, dialog } = await openBuilder();
    await toTimes(user, dialog);
    await pickAll(user, dialog);

    const selected = within(dialog).getByRole('list', { name: 'Selected times' });
    const [first] = within(selected).getAllByRole('button');
    if (first === undefined) throw new Error('expected the control');
    await user.click(first);

    expect(within(dialog).getByText('Selected: 2 of 10')).toBeInTheDocument();
  });

  it('has no axe violations on the times step', async () => {
    serve();
    const { user, dialog } = await openBuilder();
    await toTimes(user, dialog);
    await within(dialog).findAllByRole('button', { name: /^Offer / });

    expect((await axe(dialog)).violations).toEqual([]);
  });
});
