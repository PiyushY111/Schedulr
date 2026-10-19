import { act, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';

import type { BookingConfirmation, PublicEventPage } from '@scheduler/shared';

import type {
  TurnstileApi,
  TurnstileRenderOptions,
} from '../../../features/booking/lib/turnstile.ts';
import { API, failure, ok, publicEventFixture } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';

vi.mock('../../../lib/clock.ts', () => ({ now: () => Date.UTC(2026, 9, 7, 12) }));

const SLOT = '2026-10-09T05:00:00Z';
const BOOK = `/jane/intro/book?slot=${SLOT}&tz=Asia/Kolkata&duration=30&fmt=24`;

const confirmation: BookingConfirmation = {
  uid: 'bk_abc123',
  status: 'CONFIRMED',
  startUtc: SLOT,
  endUtc: '2026-10-09T05:30:00Z',
  timeZone: 'Asia/Kolkata',
  title: 'Intro call with Jane Doe',
  location: {
    kind: 'google_meet',
    label: 'Google Meet',
    text: 'https://meet.google.com/abc-defg-hij',
    href: 'https://meet.google.com/abc-defg-hij',
  },
  manageUrl: 'http://localhost:5173/manage/tok_manage',
  icsUrl: 'http://localhost:3100/api/v1/public/bookings/bk_abc123/ics?token=tok_ics',
  redirectUrl: null,
};

const guarded = (formToken = 'v1.1.mac'): PublicEventPage => ({
  ...publicEventFixture(),
  botCheck: { turnstileSiteKey: 'site-key', formToken },
});

let widget: TurnstileRenderOptions | undefined;
const fakeTurnstile: TurnstileApi = {
  render: vi.fn((_el: HTMLElement, options: TurnstileRenderOptions) => {
    widget = options;
    return 'w1';
  }),
  reset: vi.fn(),
  remove: vi.fn(),
};

let sent: { body: Record<string, unknown>; key: string | null }[] = [];
let pageLoads = 0;

function serve(page: () => PublicEventPage, respond: () => Response) {
  sent = [];
  pageLoads = 0;
  server.use(
    http.get(`${API}/public/jane/intro`, () => {
      pageLoads += 1;
      return HttpResponse.json(ok(page()));
    }),
    http.post(`${API}/public/bookings/jane/intro`, async ({ request }) => {
      sent.push({
        body: (await request.json()) as Record<string, unknown>,
        key: request.headers.get('Idempotency-Key'),
      });
      return respond();
    }),
  );
}

async function fillAndSolve(user: ReturnType<typeof renderRoute>['user'], token = 'tok-1') {
  await user.type(await screen.findByLabelText('Name'), 'Ann Lee');
  await user.type(screen.getByLabelText('Email'), 'ann@example.com');
  await waitFor(() => {
    expect(widget).toBeDefined();
  });
  act(() => widget?.callback?.(token));
}

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
  widget = undefined;
  vi.mocked(fakeTurnstile.render).mockClear();
  vi.mocked(fakeTurnstile.reset).mockClear();
  window.turnstile = fakeTurnstile;
});

afterEach(() => {
  delete window.turnstile;
});

describe('booking form bot protection (Phase 8 M2)', () => {
  it('waits for the security check before Book is enabled', async () => {
    serve(guarded, () => HttpResponse.json(ok(confirmation), { status: 201 }));
    const { user } = renderRoute(BOOK);
    await user.type(await screen.findByLabelText('Name'), 'Ann Lee');

    expect(screen.getByRole('button', { name: 'Book' })).toBeDisabled();
    expect(screen.getByRole('group', { name: 'Security check' })).toBeInTheDocument();

    await waitFor(() => {
      expect(widget).toBeDefined();
    });
    act(() => widget?.callback?.('tok-1'));
    expect(screen.getByRole('button', { name: 'Book' })).toBeEnabled();
  });

  it('sends the token, the form token and no honeypot value beside the booking', async () => {
    serve(guarded, () => HttpResponse.json(ok(confirmation), { status: 201 }));
    const { user } = renderRoute(BOOK);
    await fillAndSolve(user);

    await user.click(screen.getByRole('button', { name: 'Book' }));

    await waitFor(() => {
      expect(sent).toHaveLength(1);
    });
    expect(sent[0]?.body.bot).toEqual({ formToken: 'v1.1.mac', turnstileToken: 'tok-1' });
    expect(sent[0]?.body.form).toMatchObject({ name: 'Ann Lee' });
  });

  it('keeps the honeypot out of reach (hidden from assistive tech, not tabbable)', async () => {
    serve(guarded, () => HttpResponse.json(ok(confirmation), { status: 201 }));
    const { container } = renderRoute(BOOK);
    await screen.findByLabelText('Name');

    const honeypot = container.querySelector<HTMLInputElement>('input[name="website"]');
    expect(honeypot).not.toBeNull();
    expect(honeypot).toHaveAttribute('tabindex', '-1');
    expect(honeypot).toHaveAttribute('autocomplete', 'off');
    expect(honeypot?.closest('[aria-hidden="true"]')).not.toBeNull();
    expect(screen.queryByRole('textbox', { name: 'Website' })).not.toBeInTheDocument();
  });

  it('passes axe with the widget and the honeypot present', async () => {
    serve(guarded, () => HttpResponse.json(ok(confirmation), { status: 201 }));
    const { container } = renderRoute(BOOK);
    await screen.findByLabelText('Name');

    expect((await axe(container)).violations).toEqual([]);
  });

  it('after a refusal: says try again, resets the widget and fetches a fresh form token', async () => {
    let formToken = 'v1.1.first';
    serve(
      () => guarded(formToken),
      () => HttpResponse.json(failure('VALIDATION_FAILED', 'Please try again'), { status: 400 }),
    );
    const { user } = renderRoute(BOOK);
    await fillAndSolve(user);
    formToken = 'v1.2.second';

    await user.click(screen.getByRole('button', { name: 'Book' }));

    expect(await screen.findByText('Please try again.')).toBeInTheDocument();
    expect(fakeTurnstile.reset).toHaveBeenCalledWith('w1');
    expect(screen.getByRole('button', { name: 'Book' })).toBeDisabled();
    await waitFor(() => {
      expect(pageLoads).toBe(2);
    });
  });

  it('sends nothing extra when the API asks for no bot checks', async () => {
    serve(
      () => publicEventFixture(),
      () => HttpResponse.json(ok(confirmation), { status: 201 }),
    );
    const { user, container } = renderRoute(BOOK);
    await user.type(await screen.findByLabelText('Name'), 'Ann Lee');
    await user.type(screen.getByLabelText('Email'), 'ann@example.com');

    await user.click(screen.getByRole('button', { name: 'Book' }));

    await waitFor(() => {
      expect(sent).toHaveLength(1);
    });
    expect(sent[0]?.body).not.toHaveProperty('bot');
    expect(container.querySelector('input[name="website"]')).toBeNull();
    expect(fakeTurnstile.render).not.toHaveBeenCalled();
  });
});

describe('booking form rate limit (Phase 8 M1)', () => {
  it('disables Book and counts down Retry-After after a 429', async () => {
    serve(
      () => publicEventFixture(),
      () =>
        HttpResponse.json(failure('RATE_LIMITED', 'Too many requests', { retryAfterSeconds: 42 }), {
          status: 429,
          headers: { 'Retry-After': '42' },
        }),
    );
    const { user } = renderRoute(BOOK);
    await user.type(await screen.findByLabelText('Name'), 'Ann Lee');
    await user.type(screen.getByLabelText('Email'), 'ann@example.com');

    await user.click(screen.getByRole('button', { name: 'Book' }));

    const button = await screen.findByRole('button', { name: 'Try again in 42s' });
    expect(button).toBeDisabled();
    expect(screen.getByText(/too many booking attempts/i)).toBeInTheDocument();
  });
});
