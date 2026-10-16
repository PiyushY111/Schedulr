import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it } from 'vitest';
import { axe } from 'vitest-axe';

import type { EmailMessagesPage } from '@scheduler/shared';

import { API, ok } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';

import { listItem } from './fixtures.ts';

/** Phase 10 M6: Email → Messages. */
const requests: URLSearchParams[] = [];
const testSends: unknown[] = [];

function serve(pages: EmailMessagesPage[] = [{ items: [listItem()], nextCursor: null }]) {
  requests.length = 0;
  testSends.length = 0;
  server.use(
    http.get(`${API}/email/messages`, ({ request }) => {
      const params = new URL(request.url).searchParams;
      requests.push(params);
      const page = params.get('cursor') === null ? pages[0] : pages[1];
      return HttpResponse.json(ok(page ?? { items: [], nextCursor: null }));
    }),
    http.get(`${API}/email/test-send/templates`, () =>
      HttpResponse.json(
        ok([
          { key: 'booking.confirmed.invitee', category: 'TRANSACTIONAL' },
          { key: 'booking.reminder', category: 'REMINDER' },
        ]),
      ),
    ),
    http.post(`${API}/email/test-send`, async ({ request }) => {
      testSends.push(await request.json());
      return HttpResponse.json(ok({ queued: true, to: 'jane@example.com' }), { status: 202 });
    }),
  );
}

const lastRequest = () => requests.at(-1) ?? new URLSearchParams();

beforeEach(() => {
  serve();
});

describe('message log', () => {
  it('lists messages with recipient, subject, kind and status', async () => {
    renderRoute('/app/email/messages');
    const table = await screen.findByRole('table', { name: 'Emails' });

    const row = within(table).getByRole('row', { name: /sam@example.test/ });
    expect(within(row).getByText('Confirmed: Intro with Asha Rao')).toBeInTheDocument();
    expect(within(row).getByText('Booking')).toBeInTheDocument();
    expect(within(row).getByText('Sent')).toBeInTheDocument();
    expect(within(row).getByRole('link', { name: /Confirmed: Intro/ })).toHaveAttribute(
      'href',
      '/app/email/messages/0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90',
    );
  });

  it('reads its filters from the URL (a shareable link)', async () => {
    renderRoute('/app/email/messages?status=BOUNCED&q=sam%40example');
    await screen.findByRole('table', { name: 'Emails' });

    expect(lastRequest().get('status')).toBe('BOUNCED');
    expect(lastRequest().get('q')).toBe('sam@example');
    expect(screen.getByLabelText('Status')).toHaveValue('BOUNCED');
    expect(screen.getByLabelText('Search')).toHaveValue('sam@example');
  });

  it('writes filter changes to the URL and asks the API again', async () => {
    const { user, router } = renderRoute('/app/email/messages');
    await screen.findByRole('table', { name: 'Emails' });

    await user.selectOptions(screen.getByLabelText('Status'), 'BOUNCED');
    await user.selectOptions(screen.getByLabelText('Kind'), 'REMINDER');

    await waitFor(() => {
      expect(lastRequest().get('category')).toBe('REMINDER');
    });
    expect(lastRequest().get('status')).toBe('BOUNCED');
    expect(router.state.location.search).toContain('status=BOUNCED');
    expect(router.state.location.search).toContain('category=REMINDER');
  });

  it('searches only from 3 characters', async () => {
    const { user } = renderRoute('/app/email/messages');
    await screen.findByRole('table', { name: 'Emails' });

    await user.type(screen.getByLabelText('Search'), 'sa');
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(requests.every((params) => params.get('q') === null)).toBe(true);

    await user.type(screen.getByLabelText('Search'), 'm');
    await waitFor(() => {
      expect(lastRequest().get('q')).toBe('sam');
    });
  });

  it('loads the next page with the cursor', async () => {
    serve([
      { items: [listItem()], nextCursor: 'next-1' },
      {
        items: [listItem({ id: 'a1111111-1111-4111-8111-111111111111', to: 'lee@example.test' })],
        nextCursor: null,
      },
    ]);
    const { user } = renderRoute('/app/email/messages');
    await screen.findByRole('table', { name: 'Emails' });

    await user.click(screen.getByRole('button', { name: 'Load more' }));

    expect(await screen.findByRole('row', { name: /lee@example.test/ })).toBeInTheDocument();
    expect(lastRequest().get('cursor')).toBe('next-1');
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
  });

  it('sends a test of a chosen template to the owner', async () => {
    const { user } = renderRoute('/app/email/messages');
    await screen.findByRole('table', { name: 'Emails' });

    await user.click(screen.getByRole('button', { name: 'Send test' }));
    const dialog = await screen.findByRole('dialog', { name: 'Send a test email' });
    await user.selectOptions(within(dialog).getByLabelText('Template'), 'booking.reminder');
    await user.click(within(dialog).getByRole('button', { name: 'Send' }));

    await waitFor(() => {
      expect(testSends).toEqual([{ template: 'booking.reminder' }]);
    });
  });

  it('has no accessibility violations', async () => {
    const { container } = renderRoute('/app/email/messages');
    await screen.findByRole('table', { name: 'Emails' });

    expect((await axe(container)).violations).toEqual([]);
  });
});
