import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it } from 'vitest';
import { axe } from 'vitest-axe';

import type { SuppressionView } from '@scheduler/shared';

import { API, ok } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';

/** Phase 10 M6: Email → Suppressions. */
const PATH = '/app/email/suppressions';
const calls: string[] = [];

const row = (id: string, email: string, reason: SuppressionView['reason']): SuppressionView => ({
  id,
  email,
  scope: 'ALL',
  reason,
  sourceMessageId: null,
  createdAt: '2026-10-10T09:00:00.000Z',
});

const BOUNCE = 'a1111111-1111-4111-8111-111111111111';
const COMPLAINT = 'b2222222-2222-4222-8222-222222222222';

function serve() {
  calls.length = 0;
  server.use(
    http.get(`${API}/email/suppressions`, ({ request }) => {
      calls.push(`GET ${new URL(request.url).search}`);
      return HttpResponse.json(
        ok({
          items: [
            row(BOUNCE, 'gone@example.test', 'HARD_BOUNCE'),
            row(COMPLAINT, 'angry@example.test', 'COMPLAINT'),
          ],
          nextCursor: null,
        }),
      );
    }),
    http.post(`${API}/email/suppressions`, async ({ request }) => {
      calls.push(`POST ${JSON.stringify(await request.json())}`);
      return HttpResponse.json(
        ok(row('c3333333-3333-4333-8333-333333333333', 'new@example.test', 'MANUAL')),
        {
          status: 201,
        },
      );
    }),
    http.delete(`${API}/email/suppressions/:id`, ({ request, params }) => {
      calls.push(`DELETE ${String(params.id)}${new URL(request.url).search}`);
      return new HttpResponse(null, { status: 204 });
    }),
  );
}

beforeEach(() => {
  serve();
});

describe('suppressions', () => {
  it('lists suppressed addresses with the reason', async () => {
    renderRoute(PATH);
    const table = await screen.findByRole('table', { name: 'Suppressed addresses' });

    expect(within(table).getByRole('row', { name: /gone@example.test/ })).toHaveTextContent(
      'Hard bounce',
    );
    expect(within(table).getByRole('row', { name: /angry@example.test/ })).toHaveTextContent(
      'Spam complaint',
    );
  });

  it('filters by reason', async () => {
    const { user } = renderRoute(PATH);
    await screen.findByRole('table', { name: 'Suppressed addresses' });

    await user.selectOptions(screen.getByLabelText('Reason'), 'COMPLAINT');

    await waitFor(() => {
      expect(calls.at(-1)).toContain('reason=COMPLAINT');
    });
  });

  it('adds an address by hand', async () => {
    const { user } = renderRoute(PATH);
    await screen.findByRole('table', { name: 'Suppressed addresses' });

    await user.type(screen.getByLabelText('Email address'), 'new@example.test');
    await user.click(screen.getByRole('button', { name: 'Suppress' }));

    await waitFor(() => {
      expect(calls).toContain('POST {"email":"new@example.test"}');
    });
  });

  it('removes a bounce after confirming', async () => {
    const { user } = renderRoute(PATH);
    const table = await screen.findByRole('table', { name: 'Suppressed addresses' });

    await user.click(within(table).getByRole('button', { name: 'Remove gone@example.test' }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Remove' }));

    await waitFor(() => {
      expect(calls).toContain(`DELETE ${BOUNCE}`);
    });
  });

  it('warns strongly before lifting a spam complaint, and sends the extra yes', async () => {
    const { user } = renderRoute(PATH);
    const table = await screen.findByRole('table', { name: 'Suppressed addresses' });

    await user.click(within(table).getByRole('button', { name: 'Remove angry@example.test' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent(/marked your email as spam/i);
    await user.click(within(dialog).getByRole('button', { name: 'Remove anyway' }));

    await waitFor(() => {
      expect(calls).toContain(`DELETE ${COMPLAINT}?confirmComplaint=true`);
    });
  });

  it('has no accessibility violations', async () => {
    const { container } = renderRoute(PATH);
    await screen.findByRole('table', { name: 'Suppressed addresses' });

    expect((await axe(container)).violations).toEqual([]);
  });
});
