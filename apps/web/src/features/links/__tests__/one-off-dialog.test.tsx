import { screen, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';

import type { CreatedOneOff, LinksPage } from '@scheduler/shared';

import { API, eventTypeFixture, failure, ok } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';

vi.mock('../../../lib/clock.ts', () => ({ now: () => Date.UTC(2026, 9, 14, 6) }));

/** Phase 11 M3: the "One-off meeting" dialog. The owner (Asia/Kolkata) picks windows. */

const created = (overrides: Partial<CreatedOneOff> = {}): CreatedOneOff => ({
  id: 'link-9',
  kind: 'ONE_OFF',
  eventTypeId: 'hidden-1',
  eventTitle: 'Coffee with Priya',
  label: null,
  state: 'active',
  dateFrom: null,
  dateTo: null,
  windows: [{ startUtc: '2026-10-20T04:30:00Z', endUtc: '2026-10-20T07:30:00Z' }],
  expiresAt: '2026-10-20T07:30:00Z',
  usedAt: null,
  revokedAt: null,
  createdAt: '2026-10-14T06:00:00Z',
  booking: null,
  url: 'https://cal.test/l/oneoff',
  effectiveWindows: [{ startUtc: '2026-10-20T04:30:00Z', endUtc: '2026-10-20T06:00:00Z' }],
  ...overrides,
});

function serve(respond: () => Response = () => HttpResponse.json(ok(created()), { status: 201 })) {
  const bodies: unknown[] = [];
  const empty: LinksPage = { items: [], nextCursor: null };
  server.use(
    http.get(`${API}/links`, () => HttpResponse.json(ok(empty))),
    http.get(`${API}/event-types`, () =>
      HttpResponse.json(ok([eventTypeFixture({ id: 'event-1', title: 'Intro call' })])),
    ),
    http.post(`${API}/one-off-meetings`, async ({ request }) => {
      bodies.push(await request.json());
      return respond();
    }),
  );
  return bodies;
}

async function openDialog() {
  const view = renderRoute('/app/links');
  // The clipboard stub exists once userEvent is set up (in renderRoute).
  vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  await view.user.click(await screen.findByRole('button', { name: 'New one-off meeting' }));
  const dialog = await screen.findByRole('dialog', { name: 'New one-off meeting' });
  return { ...view, dialog };
}

async function fill(user: Awaited<ReturnType<typeof openDialog>>['user'], dialog: HTMLElement) {
  await user.type(within(dialog).getByLabelText('Title'), 'Coffee with Priya');
  await user.click(within(dialog).getByRole('button', { name: '45 min' }));
  await user.selectOptions(within(dialog).getByLabelText('Where'), 'in_person');
  await user.type(within(dialog).getByLabelText('Address'), 'Blue Tokai, Indiranagar');
  const day = within(dialog).getByLabelText('Window 1 day');
  await user.clear(day);
  await user.type(day, '2026-10-20');
  const from = within(dialog).getByLabelText('Window 1 from');
  await user.clear(from);
  await user.type(from, '10:00');
  const to = within(dialog).getByLabelText('Window 1 to');
  await user.clear(to);
  await user.type(to, '13:00');
}

describe('one-off meeting dialog (Phase 11 M3)', () => {
  it('sends the title, duration, place and windows in the owner’s zone', async () => {
    const bodies = serve();
    const { user, dialog } = await openDialog();

    await fill(user, dialog);
    await user.click(within(dialog).getByRole('button', { name: 'Create meeting link' }));

    expect(await screen.findByDisplayValue('https://cal.test/l/oneoff')).toBeInTheDocument();
    expect(bodies[0]).toEqual({
      title: 'Coffee with Priya',
      durationMin: 45,
      location: { kind: 'in_person', address: 'Blue Tokai, Indiranagar' },
      // 10:00–13:00 in Kolkata (UTC+5:30).
      windows: [{ startUtc: '2026-10-20T04:30:00Z', endUtc: '2026-10-20T07:30:00Z' }],
    });
  });

  it('shows when each window is actually free, and warns about one with no free time', async () => {
    serve(() =>
      HttpResponse.json(
        ok(
          created({
            windows: [
              { startUtc: '2026-10-20T04:30:00Z', endUtc: '2026-10-20T07:30:00Z' },
              { startUtc: '2026-10-21T04:30:00Z', endUtc: '2026-10-21T07:30:00Z' },
            ],
          }),
        ),
        { status: 201 },
      ),
    );
    const { user, dialog } = await openDialog();

    await fill(user, dialog);
    await user.click(within(dialog).getByRole('button', { name: 'Create meeting link' }));

    expect(await screen.findByText(/Free: 10:00 – 11:30/)).toBeInTheDocument();
    expect(screen.getByText(/No free time in this window/)).toBeInTheDocument();
  });

  it('adds and removes windows', async () => {
    serve();
    const { user, dialog } = await openDialog();

    await user.click(within(dialog).getByRole('button', { name: 'Add window' }));
    expect(within(dialog).getByLabelText('Window 2 day')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Remove window 2' }));

    expect(within(dialog).queryByLabelText('Window 2 day')).not.toBeInTheDocument();
  });

  it('shows the server’s reason for refusing the windows', async () => {
    serve(() =>
      HttpResponse.json(
        failure('VALIDATION_FAILED', 'Invalid request', {
          body: {
            formErrors: [],
            fieldErrors: { windows: ['Windows must not overlap'] },
            issues: [{ path: ['windows'], message: 'Windows must not overlap' }],
          },
        }),
        { status: 400 },
      ),
    );
    const { user, dialog } = await openDialog();

    await fill(user, dialog);
    await user.click(within(dialog).getByRole('button', { name: 'Create meeting link' }));

    expect(await within(dialog).findByText('Windows must not overlap')).toBeInTheDocument();
  });

  it('opens from the owner calendar too', async () => {
    serve();
    server.use(
      http.get(`${API}/calendar`, () =>
        HttpResponse.json(
          ok({
            items: [],
            meta: { pausedAt: null, calendars: [], lastSyncedAt: null, canBlock: false },
          }),
        ),
      ),
    );
    const { user } = renderRoute('/app/calendar');

    await user.click(await screen.findByRole('button', { name: 'One-off meeting' }));

    expect(await screen.findByRole('dialog', { name: 'New one-off meeting' })).toBeInTheDocument();
  });

  it('has no axe violations', async () => {
    serve();
    const { dialog } = await openDialog();

    expect((await axe(dialog)).violations).toEqual([]);
  });
});
