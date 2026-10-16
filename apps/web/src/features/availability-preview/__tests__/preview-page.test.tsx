import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';

import type { SlotsResponse } from '@scheduler/shared';

import { API, eventTypeFixture, failure, ok } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';

// Wednesday 2026-10-07 12:00 UTC: the week shown is Mon 10-05 … Sun 10-11.
vi.mock('../../../lib/clock.ts', () => ({ now: () => Date.UTC(2026, 9, 7, 12) }));

const INTRO = eventTypeFixture({ title: 'Intro', durations: [30, 60], defaultDuration: 30 });

const WEEK: SlotsResponse = {
  timeZone: 'America/New_York',
  duration: 30,
  days: [
    {
      date: '2026-10-05',
      slots: [
        { start: '2026-10-05T13:00:00Z', end: '2026-10-05T13:30:00Z' },
        { start: '2026-10-05T13:30:00Z', end: '2026-10-05T14:00:00Z' },
      ],
    },
    { date: '2026-10-07', slots: [{ start: '2026-10-07T18:00:00Z', end: '2026-10-07T18:30:00Z' }] },
  ],
};

let requests: URLSearchParams[] = [];

function serve(
  respond: (query: URLSearchParams) => Response | Promise<Response> = () =>
    HttpResponse.json(ok(WEEK)),
) {
  requests = [];
  server.use(
    http.get(`${API}/event-types`, () => HttpResponse.json(ok([INTRO]))),
    http.get(`${API}/availability/preview`, ({ request }) => {
      const query = new URL(request.url).searchParams;
      requests.push(query);
      return respond(query);
    }),
  );
}

async function open() {
  const view = renderRoute('/app/availability/preview');
  await screen.findByRole('heading', { name: 'Preview slots' });
  return view;
}

/** A day column, once the slots have loaded (it is a skeleton until then). */
const column = (heading: string) => screen.findByRole('list', { name: heading });

beforeEach(() => {
  window.localStorage.setItem('tz', 'America/New_York');
});

afterEach(() => {
  window.localStorage.clear();
});

describe('availability preview', () => {
  it('asks for the current week of the first event and shows its slots in 24-hour time', async () => {
    serve();
    await open();

    expect(await within(await column('Mon, Oct 5')).findByText('09:00')).toBeInTheDocument();
    expect(within(await column('Mon, Oct 5')).getByText('09:30')).toBeInTheDocument();
    expect(within(await column('Wed, Oct 7')).getByText('14:00')).toBeInTheDocument();
    expect(within(await column('Tue, Oct 6')).getByText('No availability')).toBeInTheDocument();
    expect(Object.fromEntries(requests[0] ?? [])).toEqual({
      eventTypeId: INTRO.id,
      from: '2026-10-05',
      to: '2026-10-11',
      tz: 'America/New_York',
      duration: '30',
    });
  });

  it('asks again in the new zone when the zone changes', async () => {
    serve();
    const { user } = await open();
    await within(await column('Mon, Oct 5')).findByText('09:00');

    const zone = screen.getByRole('combobox', { name: 'Time zone' });
    await user.clear(zone);
    await user.type(zone, 'kolkata');
    await user.keyboard('{Enter}');

    await waitFor(() => {
      expect(requests.at(-1)?.get('tz')).toBe('Asia/Kolkata');
    });
    expect(window.localStorage.getItem('tz')).toBe('Asia/Kolkata');
  });

  it('moves a week at a time and changes the duration', async () => {
    serve();
    const { user } = await open();
    await within(await column('Mon, Oct 5')).findByText('09:00');

    await user.click(screen.getByRole('button', { name: 'Next week' }));
    await waitFor(() => {
      expect(requests.at(-1)?.get('from')).toBe('2026-10-12');
    });
    await user.click(screen.getByRole('button', { name: 'This week' }));
    await user.selectOptions(screen.getByLabelText('Duration'), '60');

    await waitFor(() => {
      expect(requests.at(-1)?.get('duration')).toBe('60');
    });
    expect(requests.at(-1)?.get('from')).toBe('2026-10-05');
  });

  it('says so when the whole week has no slots', async () => {
    serve(() => HttpResponse.json(ok({ ...WEEK, days: [] })));
    await open();

    expect(await screen.findByText(/^No availability this week./)).toBeInTheDocument();
  });

  it('shows an API error with its request id', async () => {
    serve(() => HttpResponse.json(failure('INTERNAL', 'Something went wrong'), { status: 500 }));
    await open();

    expect(await screen.findByText(/Something went wrong/)).toBeInTheDocument();
    expect(screen.getByText(/req-test/)).toBeInTheDocument();
  });

  it('has no axe violations', async () => {
    serve();
    const { container } = await open();
    await within(await column('Mon, Oct 5')).findByText('09:00');

    expect((await axe(container)).violations).toEqual([]);
  });
});
