import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it } from 'vitest';
import { axe } from 'vitest-axe';

import type { EmailMessageDetail } from '@scheduler/shared';

import { API, failure, ok } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';

import { ALL_EVENT_TYPES, detail, MESSAGE_ID } from './fixtures.ts';

/** Phase 10 M6: one email's summary, timeline, headers and actions. */
const PATH = `/app/email/messages/${MESSAGE_ID}`;
const HEADERS =
  'DKIM-Signature: v=1; a=rsa-sha256; b=abcdefghijklmnopqrstuvwxyz0123456789\r\nSubject: Confirmed';
let resends = 0;

function serve(message: EmailMessageDetail = detail(), resendStatus = 202) {
  resends = 0;
  server.use(
    http.get(`${API}/email/messages/:id`, () => HttpResponse.json(ok(message))),
    http.get(
      `${API}/email/messages/:id/headers`,
      () => new HttpResponse(HEADERS, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } }),
    ),
    http.post(`${API}/email/messages/:id/resend`, () => {
      resends += 1;
      return resendStatus === 202
        ? HttpResponse.json(ok({ queued: true, n: 1 }), { status: 202 })
        : HttpResponse.json(
            failure('CONFLICT', 'The recipient is suppressed; remove the suppression first', {
              reason: 'suppressed',
              suppression: 'HARD_BOUNCE',
            }),
            { status: 409 },
          );
    }),
  );
}

beforeEach(() => {
  serve();
});

describe('message detail', () => {
  it('shows the summary and links to the booking', async () => {
    renderRoute(PATH);

    expect(
      await screen.findByRole('heading', { name: 'Confirmed: Intro with Asha Rao' }),
    ).toBeInTheDocument();
    expect(screen.getByText(`<${MESSAGE_ID}@mail.scheduler.test>`)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View booking' })).toHaveAttribute(
      'href',
      '/app/bookings?booking=bk7Fq2kLm9Xp4Rt8Vw1Yz3',
    );
  });

  it('shows the delivery timeline in order, with codes, MX and the next attempt', async () => {
    renderRoute(PATH);
    const timeline = await screen.findByRole('list', { name: 'Delivery timeline' });

    const items = within(timeline).getAllByRole('listitem');
    expect(items.map((item) => within(item).getByRole('heading').textContent)).toEqual([
      'Queued',
      'Deferred (will retry)',
      'Sent',
    ]);
    expect(items[1]).toHaveTextContent('421 try later');
    expect(items[1]).toHaveTextContent('Next attempt');
    expect(items[2]).toHaveTextContent('mx.example.test');
  });

  it('renders every event type with its own label', async () => {
    serve(
      detail({
        events: ALL_EVENT_TYPES.map((type, index) => ({
          id: `e${String(index)}`,
          type,
          at: `2026-10-12T04:${String(10 + index)}:00.000Z`,
          summary: null,
          detail: null,
        })),
      }),
    );
    renderRoute(PATH);
    const timeline = await screen.findByRole('list', { name: 'Delivery timeline' });

    const labels = within(timeline)
      .getAllByRole('heading')
      .map((heading) => heading.textContent);
    expect(labels).toHaveLength(ALL_EVENT_TYPES.length);
    expect(new Set(labels).size).toBe(ALL_EVENT_TYPES.length);
    expect(labels).not.toContain('Other event');
    expect(within(timeline).getByText(/Opened \(approximate\)/)).toBeInTheDocument();
  });

  it('says why an open or click may not be a person (Phase 10 M8)', async () => {
    const event = (id: string, type: string, minute: number, extra: Record<string, unknown>) => ({
      id,
      type,
      at: `2026-10-12T05:${String(minute).padStart(2, '0')}:00.000Z`,
      summary: null,
      detail: extra,
    });
    serve(
      detail({
        events: [
          event('o1', 'OPENED', 0, { approximate: true, reason: 'gmail_image_proxy' }),
          event('c1', 'CLICKED', 1, {
            index: 0,
            approximate: true,
            reason: 'prefetch_on_delivery',
          }),
          event('o2', 'OPENED', 2, { approximate: false }),
        ],
      }),
    );
    renderRoute(PATH);
    const timeline = await screen.findByRole('list', { name: 'Delivery timeline' });

    const items = within(timeline).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('Gmail image proxy');
    expect(items[1]).toHaveTextContent('Security scanner (right after sending)');
    expect(items[2]).not.toHaveTextContent('Likely');
  });

  it('shows the raw headers on their tab, with a copy button', async () => {
    const { user } = renderRoute(PATH);
    await screen.findByRole('heading', { name: 'Confirmed: Intro with Asha Rao' });

    await user.click(screen.getByRole('tab', { name: 'Headers' }));

    expect(await screen.findByText(/Subject: Confirmed/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy headers' })).toBeInTheDocument();
  });

  it('previews the body in a sandboxed frame, or says it was purged', async () => {
    const { user, unmount } = renderRoute(PATH);
    await screen.findByRole('heading', { name: 'Confirmed: Intro with Asha Rao' });
    await user.click(screen.getByRole('tab', { name: 'Content' }));
    const frame = screen.getByTitle('Email content');
    expect(frame).toHaveAttribute('sandbox', '');
    unmount();

    serve(detail({ html: null, text: null, bodyPurgedAt: '2026-11-12T00:00:00.000Z' }));
    const purged = renderRoute(PATH);
    await screen.findByRole('heading', { name: 'Confirmed: Intro with Asha Rao' });
    await purged.user.click(screen.getByRole('tab', { name: 'Content' }));
    expect(screen.getByText(/no longer kept/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Resend' })).toBeDisabled();
  });

  it('resends, and explains a refusal', async () => {
    const { user, unmount } = renderRoute(PATH);
    await screen.findByRole('heading', { name: 'Confirmed: Intro with Asha Rao' });

    await user.click(screen.getByRole('button', { name: 'Resend' }));
    await waitFor(() => {
      expect(resends).toBe(1);
    });
    expect(await screen.findByText(/resend queued/i)).toBeInTheDocument();
    unmount();

    serve(detail(), 409);
    const refused = renderRoute(PATH);
    await screen.findByRole('heading', { name: 'Confirmed: Intro with Asha Rao' });
    await refused.user.click(screen.getByRole('button', { name: 'Resend' }));
    expect(await screen.findByText(/recipient is suppressed/i)).toBeInTheDocument();
  });

  it('links a resend and its original both ways', async () => {
    serve(
      detail({
        resentFromId: 'a1111111-1111-4111-8111-111111111111',
        resends: [
          {
            id: 'b2222222-2222-4222-8222-222222222222',
            status: 'QUEUED',
            createdAt: '2026-10-12T05:00:00.000Z',
          },
        ],
      }),
    );
    renderRoute(PATH);

    expect(await screen.findByRole('link', { name: 'Original email' })).toHaveAttribute(
      'href',
      '/app/email/messages/a1111111-1111-4111-8111-111111111111',
    );
    expect(screen.getByRole('link', { name: /Resent/ })).toHaveAttribute(
      'href',
      '/app/email/messages/b2222222-2222-4222-8222-222222222222',
    );
  });

  it('has no accessibility violations', async () => {
    const { container } = renderRoute(PATH);
    await screen.findByRole('list', { name: 'Delivery timeline' });

    expect((await axe(container)).violations).toEqual([]);
  });
});
