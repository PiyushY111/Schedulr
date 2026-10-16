import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';

import type { PublicPollView, VoteView } from '@scheduler/shared';

import { API, failure, ok } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';

vi.mock('../../../lib/clock.ts', () => ({ now: () => Date.UTC(2026, 9, 14, 12) }));

/** Phase 11 M4: the public poll page `/p/:token` and the edit link `/p/:token/v/:editToken`. */

const TOKEN = 'P'.repeat(43);
const EDIT = 'E'.repeat(43);
const IDS = [
  '00000000-0000-4000-8000-000000000001',
  '00000000-0000-4000-8000-000000000002',
  '00000000-0000-4000-8000-000000000003',
];

const poll = (overrides: Partial<PublicPollView> = {}): PublicPollView => ({
  title: 'Quarterly planning',
  description: 'Two hours to plan Q1.',
  hostName: 'Jane Doe',
  durationMin: 60,
  locationKind: 'google_meet',
  timeZone: 'UTC',
  deadline: '2026-10-16T12:00:00Z',
  status: 'OPEN',
  votingOpen: true,
  showVoterNames: true,
  options: ['2026-10-19T09:00:00Z', '2026-10-19T11:00:00Z', '2026-10-20T09:00:00Z'].map(
    (startUtc, position) => ({
      id: IDS[position] ?? '',
      startUtc,
      endUtc: startUtc.replace(
        /T(\d\d)/,
        (_, hour: string) => `T${String(Number(hour) + 1).padStart(2, '0')}`,
      ),
      position,
      counts: { yes: position === 0 ? 1 : 0, ifNeeded: 0, no: 0 },
      voters: position === 0 ? [{ name: 'Ann', choice: 'YES' as const }] : [],
    }),
  ),
  ...overrides,
});

const view = (choice: 'YES' | 'NO'): VoteView => ({
  voterId: 'voter-1',
  name: 'Sam',
  email: 'sam@test.dev',
  choices: IDS.map((optionId) => ({ optionId, choice })),
  editUrl: `http://localhost:5173/p/${TOKEN}/v/${EDIT}`,
});

let sent: { method: string; body: unknown }[] = [];

function serve(page: () => Response = () => HttpResponse.json(ok(poll()))) {
  sent = [];
  server.use(
    http.get(`${API}/public/polls/:token`, page),
    http.post(`${API}/public/polls/:token/votes`, async ({ request }) => {
      sent.push({ method: 'POST', body: await request.json() });
      return HttpResponse.json(ok(view('YES')), { status: 201 });
    }),
    http.get(`${API}/public/polls/:token/votes/:editToken`, () =>
      HttpResponse.json(ok(view('NO'))),
    ),
    http.put(`${API}/public/polls/:token/votes/:editToken`, async ({ request }) => {
      sent.push({ method: 'PUT', body: await request.json() });
      return HttpResponse.json(ok(view('YES')));
    }),
  );
}

const group = (label: RegExp) => screen.getByRole('group', { name: label });

beforeEach(() => {
  window.localStorage.clear();
  window.localStorage.setItem('tz', 'UTC');
  window.localStorage.setItem('time-format', '24');
  serve();
});

describe('public poll page', () => {
  it('shows the times by day with counts and names, and a choice per time', async () => {
    renderRoute(`/p/${TOKEN}`);

    expect(await screen.findByRole('heading', { name: 'Quarterly planning' })).toBeInTheDocument();
    expect(screen.getByText(/1 yes · 0 if needed · Ann/)).toBeInTheDocument();
    expect(
      within(group(/Monday.*09:00 – 10:00/))
        .getAllByRole('radio')
        .map((radio) => radio.getAttribute('value')),
    ).toEqual(['YES', 'IF_NEEDED', 'NO']);
  });

  it('moves and selects with the arrow keys inside one time (radio group semantics)', async () => {
    const { user } = renderRoute(`/p/${TOKEN}`);
    await screen.findByRole('heading', { name: 'Quarterly planning' });
    const [yes, ifNeeded, no] = within(group(/Monday.*09:00 – 10:00/)).getAllByRole('radio');

    if (yes === undefined) throw new Error('expected the control');
    await user.click(yes);
    await user.keyboard('{ArrowRight}');

    expect(ifNeeded).toBeChecked();
    expect(ifNeeded).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(no).toBeChecked();
    expect(yes).not.toBeChecked();
  });

  it('shows the times in another zone when the viewer switches', async () => {
    const { user } = renderRoute(`/p/${TOKEN}`);
    expect(await screen.findAllByText('09:00 – 10:00')).not.toHaveLength(0);

    await user.type(screen.getByRole('combobox', { name: 'Time zone' }), 'Kolkata{Enter}');

    await waitFor(() => {
      expect(screen.getAllByText('14:30 – 15:30')).not.toHaveLength(0);
    });
  });

  it('wants every time answered, then votes and shows the edit link', async () => {
    const { user } = renderRoute(`/p/${TOKEN}`);
    await screen.findByRole('heading', { name: 'Quarterly planning' });

    await user.type(screen.getByLabelText('Name'), 'Sam');
    await user.type(screen.getByLabelText('Email'), 'sam@test.dev');
    await user.click(screen.getByRole('button', { name: 'Send my answers' }));
    expect(screen.getByText('Answer every time (3 left).')).toBeInTheDocument();

    for (const radio of screen.getAllByRole('radio', { name: 'Yes' })) await user.click(radio);
    await user.click(screen.getByRole('button', { name: 'Send my answers' }));

    expect(await screen.findByText(/Your answers are saved/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /\/v\// })).toHaveAttribute(
      'href',
      `http://localhost:5173/p/${TOKEN}/v/${EDIT}`,
    );
    expect(sent[0]).toEqual({
      method: 'POST',
      body: {
        name: 'Sam',
        email: 'sam@test.dev',
        choices: IDS.map((optionId) => ({ optionId, choice: 'YES' })),
      },
    });
  });

  it('says what the server says when the email is already on the poll', async () => {
    server.use(
      http.post(`${API}/public/polls/:token/votes`, () =>
        HttpResponse.json(
          failure(
            'CONFLICT',
            'This email is already on the poll. We emailed you a link to vote or change your answers.',
          ),
          { status: 409 },
        ),
      ),
    );
    const { user } = renderRoute(`/p/${TOKEN}`);
    await screen.findByRole('heading', { name: 'Quarterly planning' });

    await user.type(screen.getByLabelText('Name'), 'Sam');
    await user.type(screen.getByLabelText('Email'), 'sam@test.dev');
    for (const radio of screen.getAllByRole('radio', { name: 'No' })) await user.click(radio);
    await user.click(screen.getByRole('button', { name: 'Send my answers' }));

    expect(await screen.findByText(/already on the poll/)).toBeInTheDocument();
  });

  it('loads the voter’s answers through the edit link and saves changes', async () => {
    const { user } = renderRoute(`/p/${TOKEN}/v/${EDIT}`);
    await screen.findByRole('heading', { name: 'Quarterly planning' });

    await waitFor(() => {
      expect(
        screen
          .getAllByRole('radio', { name: 'No' })
          .every((radio) => (radio as HTMLInputElement).checked),
      ).toBe(true);
    });
    expect(screen.queryByLabelText('Email')).not.toBeInTheDocument();
    const [first] = screen.getAllByRole('radio', { name: 'Yes' });
    if (first === undefined) throw new Error('expected the control');
    await user.click(first);
    await user.click(screen.getByRole('button', { name: 'Save my answers' }));

    await waitFor(() => {
      expect(sent).toHaveLength(1);
    });
    expect(sent[0]?.method).toBe('PUT');
    expect(
      (sent[0]?.body as { choices: { choice: string }[] }).choices.map((item) => item.choice),
    ).toEqual(['YES', 'NO', 'NO']);
  });

  it('shows results read-only once voting closed', async () => {
    serve(() => HttpResponse.json(ok(poll({ votingOpen: false, status: 'CLOSED' }))));
    renderRoute(`/p/${TOKEN}`);

    expect(await screen.findByText('Voting has closed.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send my answers' })).not.toBeInTheDocument();
    for (const radio of screen.getAllByRole('radio')) expect(radio).toBeDisabled();
  });

  it('shows a dedicated page for a cancelled poll, and 404 for an unknown one', async () => {
    serve(() =>
      HttpResponse.json(failure('POLL_CLOSED', 'Voting on this poll has closed'), { status: 410 }),
    );
    const { unmount } = renderRoute(`/p/${TOKEN}`);
    expect(
      await screen.findByRole('heading', { name: 'Voting on this poll has closed.' }),
    ).toBeInTheDocument();
    unmount();

    serve(() =>
      HttpResponse.json(failure('NOT_FOUND', 'This poll does not exist'), { status: 404 }),
    );
    renderRoute(`/p/${TOKEN}`);
    expect(await screen.findByText('We can’t find that page')).toBeInTheDocument();
  });

  it('asks search engines not to index it, and has no axe violations', async () => {
    const { container } = renderRoute(`/p/${TOKEN}`);
    await screen.findByRole('heading', { name: 'Quarterly planning' });

    expect(document.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe(
      'noindex, nofollow',
    );
    expect((await axe(container)).violations).toEqual([]);
  });
});
