import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';

import type { BookingConfirmation, PublicEventPage, PublicQuestion } from '@scheduler/shared';

import { leavePage } from '../../../features/booking/lib/leave-page.ts';
import { API, failure, ok, publicEventFixture } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';

vi.mock('../../../lib/clock.ts', () => ({ now: () => Date.UTC(2026, 9, 7, 12) }));
vi.mock('../../../features/booking/lib/leave-page.ts', () => ({ leavePage: vi.fn() }));

const question = (
  n: number,
  type: PublicQuestion['type'],
  label: string,
  extra: Partial<PublicQuestion> = {},
): PublicQuestion => ({
  id: `00000000-0000-4000-8000-00000000000${String(n)}`,
  type,
  label,
  helpText: null,
  options: [],
  required: false,
  ...extra,
});

const QUESTIONS = [
  question(1, 'SHORT_TEXT', 'Company', { required: true }),
  question(2, 'LONG_TEXT', 'Agenda', { helpText: 'What should we cover?' }),
  question(3, 'EMAIL', 'Work email'),
  question(4, 'PHONE', 'Mobile'),
  question(5, 'SINGLE_SELECT', 'Team size', { options: ['1-10', '11-50'], required: true }),
  question(6, 'MULTI_SELECT', 'Topics', { options: ['Pricing', 'Setup'] }),
  question(7, 'CHECKBOX', 'I agree to the terms', { required: true }),
  question(8, 'NUMBER', 'Budget'),
  question(9, 'SINGLE_SELECT', 'Country', {
    options: ['India', 'Germany', 'France', 'Spain', 'Italy', 'Japan'],
  }),
];

const SLOT = '2026-10-09T05:00:00Z';
const BOOK = `/jane/intro/book?slot=${SLOT}&tz=Asia/Kolkata&duration=30&fmt=24`;

const confirmation = (overrides: Partial<BookingConfirmation> = {}): BookingConfirmation => ({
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
  ...overrides,
});

interface Sent {
  body: Record<string, unknown>;
  key: string | null;
}
let sent: Sent[] = [];

function serve(
  page: PublicEventPage = publicEventFixture(),
  respond: (sentSoFar: number) => Response = () =>
    HttpResponse.json(ok(confirmation()), { status: 201 }),
) {
  sent = [];
  server.use(
    http.get(`${API}/public/jane/intro`, () => HttpResponse.json(ok(page))),
    http.post(`${API}/public/bookings/jane/intro`, async ({ request }) => {
      sent.push({
        body: (await request.json()) as Record<string, unknown>,
        key: request.headers.get('Idempotency-Key'),
      });
      return respond(sent.length);
    }),
  );
}

async function fillRequired(user: ReturnType<typeof renderRoute>['user']) {
  await user.type(await screen.findByLabelText('Name'), 'Ann Lee');
  await user.type(screen.getByLabelText('Email'), 'ann@example.com');
}

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
  vi.mocked(leavePage).mockClear();
  serve();
});

describe('booking form /:username/:eventSlug/book', () => {
  it('shows the chosen time and renders every question type', async () => {
    serve(publicEventFixture({ questions: QUESTIONS }));
    renderRoute(BOOK);

    const summary = await screen.findByRole('region', { name: 'Your booking' });
    expect(within(summary).getByText('Friday, October 9, 2026')).toBeInTheDocument();
    expect(within(summary).getByText('10:30 – 11:00')).toBeInTheDocument();
    expect(within(summary).getByRole('link', { name: 'Change date or time' })).toHaveAttribute(
      'href',
      expect.stringContaining('date=2026-10-09') as unknown,
    );
    expect(screen.getByLabelText(/^Company/)).toHaveAttribute('type', 'text');
    expect(screen.getByLabelText(/^Agenda/).tagName).toBe('TEXTAREA');
    expect(screen.getByLabelText(/^Agenda/)).toHaveAccessibleDescription('What should we cover?');
    expect(screen.getByLabelText(/^Work email/)).toHaveAttribute('type', 'email');
    expect(screen.getByLabelText(/^Mobile/)).toHaveAttribute('type', 'tel');
    expect(screen.getByRole('radio', { name: '11-50' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Pricing' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'I agree to the terms' })).toBeInTheDocument();
    expect(screen.getByLabelText(/^Budget/)).toHaveAttribute('inputmode', 'decimal');
    expect(screen.getByRole('combobox', { name: /^Country/ })).toBeInTheDocument();
  });

  it('validates with the shared schema and focuses the first problem', async () => {
    serve(publicEventFixture({ questions: QUESTIONS }));
    const { user } = renderRoute(BOOK);
    await user.type(await screen.findByLabelText('Email'), 'not-an-email');

    await user.click(screen.getByRole('button', { name: 'Book' }));

    expect(await screen.findByText('Enter your name')).toBeInTheDocument();
    expect(screen.getByText('Enter a valid email address')).toBeInTheDocument();
    expect(screen.getByText('This question is required')).toBeInTheDocument();
    expect(screen.getByText('Choose one of the options')).toBeInTheDocument();
    expect(screen.getByText('Please tick this box')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByLabelText('Name')).toHaveFocus();
    });
    expect(sent).toHaveLength(0);
  });

  it('fills fields from the link', async () => {
    serve(publicEventFixture({ questions: QUESTIONS }));
    renderRoute(`${BOOK}&name=Ann&email=ann@example.com&a1=Acme&a5=11-50&a6=Setup`);

    expect(await screen.findByLabelText('Name')).toHaveValue('Ann');
    expect(screen.getByLabelText('Email')).toHaveValue('ann@example.com');
    expect(screen.getByLabelText(/^Company/)).toHaveValue('Acme');
    expect(screen.getByRole('radio', { name: '11-50' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Setup' })).toBeChecked();
  });

  it('stops adding guests at the limit', async () => {
    serve(publicEventFixture({ allowGuests: true, maxGuests: 2 }));
    const { user } = renderRoute(BOOK);
    const input = await screen.findByLabelText('Guests');

    await user.type(input, 'one@example.com{Enter}two@example.com{Enter}');

    const chips = screen.getByRole('list', { name: 'Guests added' });
    expect(within(chips).getAllByRole('listitem')).toHaveLength(2);
    expect(input).toBeDisabled();
    expect(screen.getByText('You can invite up to 2 guests.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Remove one@example.com' }));
    expect(input).toBeEnabled();
  });

  it('asks for a phone number when the host calls', async () => {
    serve(publicEventFixture({ locationKinds: ['google_meet', 'phone_host_calls'] }));
    const { user } = renderRoute(BOOK);
    await fillRequired(user);

    await user.click(screen.getByRole('radio', { name: 'Phone call' }));
    await user.click(screen.getByRole('button', { name: 'Book' }));

    expect(
      await screen.findByText('Use an international number, like +44 20 7946 0958'),
    ).toBeInTheDocument();
    await user.type(screen.getByLabelText('Phone number'), '+44 20 7946 0958');
    await user.click(screen.getByRole('button', { name: 'Book' }));

    await waitFor(() => {
      expect(sent).toHaveLength(1);
    });
    expect(sent[0]?.body).toMatchObject({ locationIndex: 1, inviteePhone: '+442079460958' });
  });

  it('sends one Idempotency-Key per attempt and reuses it after a network failure', async () => {
    serve(publicEventFixture(), (count) =>
      count === 1 ? HttpResponse.error() : HttpResponse.json(ok(confirmation()), { status: 201 }),
    );
    const { user, router } = renderRoute(BOOK);
    await fillRequired(user);

    await user.click(screen.getByRole('button', { name: 'Book' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('press Book again');
    await user.click(screen.getByRole('button', { name: 'Book' }));

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/booking/bk_abc123/confirmed');
    });
    expect(sent).toHaveLength(2);
    expect(sent[0]?.key).toMatch(/^[0-9a-f-]{36}$/);
    expect(sent[1]?.key).toBe(sent[0]?.key);
    expect(sent[0]?.body).toEqual({
      startUtc: SLOT,
      durationMin: 30,
      timeZone: 'Asia/Kolkata',
      locationIndex: 0,
      form: { name: 'Ann Lee', email: 'ann@example.com', guests: [], answers: {} },
    });
  });

  it('sends the hold taken on the event page', async () => {
    window.sessionStorage.setItem(
      'booking-hold:jane/intro',
      JSON.stringify({
        holdId: '6f1c2c55-8a0a-4f7e-9d38-5b3d0f6a1c11',
        expiresAt: '2026-10-07T12:10:00Z',
        startUtc: SLOT,
      }),
    );
    const { user } = renderRoute(BOOK);

    expect(await screen.findByText('10:00')).toBeInTheDocument();
    await fillRequired(user);
    await user.click(screen.getByRole('button', { name: 'Book' }));

    await waitFor(() => {
      expect(sent[0]?.body.holdId).toBe('6f1c2c55-8a0a-4f7e-9d38-5b3d0f6a1c11');
    });
  });

  it('warns when the hold has run out, but still books', async () => {
    window.sessionStorage.setItem(
      'booking-hold:jane/intro',
      JSON.stringify({ holdId: 'h', expiresAt: '2026-10-07T11:59:00Z', startUtc: SLOT }),
    );
    renderRoute(BOOK);

    expect(await screen.findByRole('status')).toHaveTextContent('Your hold on this time has ended');
    expect(screen.getByRole('button', { name: 'Book' })).toBeEnabled();
  });

  it('offers the next free times when the slot was taken, and books the one picked', async () => {
    const nextSlots = [
      { startUtc: '2026-10-09T05:30:00Z', endUtc: '2026-10-09T06:00:00Z' },
      { startUtc: '2026-10-09T06:00:00Z', endUtc: '2026-10-09T06:30:00Z' },
      { startUtc: '2026-10-09T06:30:00Z', endUtc: '2026-10-09T07:00:00Z' },
    ];
    serve(publicEventFixture(), (count) =>
      count === 1
        ? HttpResponse.json(failure('SLOT_TAKEN', 'That time was just booked', { nextSlots }), {
            status: 409,
          })
        : HttpResponse.json(ok(confirmation({ startUtc: '2026-10-09T06:00:00Z' })), {
            status: 201,
          }),
    );
    const { user, router } = renderRoute(BOOK);
    await fillRequired(user);
    await user.click(screen.getByRole('button', { name: 'Book' }));

    const dialog = await screen.findByRole('dialog', { name: 'That time was just booked' });
    const options = within(dialog)
      .getAllByRole('button')
      .filter((button) => button.textContent.includes('–'));
    expect(options).toHaveLength(3);
    await user.click(within(dialog).getByRole('button', { name: /11:30 – 12:00/ }));

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/booking/bk_abc123/confirmed');
    });
    expect(sent[1]?.body.startUtc).toBe('2026-10-09T06:00:00Z');
    expect(sent[1]?.key).not.toBe(sent[0]?.key);
  });

  it('shows server field errors on their fields and focuses the first', async () => {
    serve(publicEventFixture({ questions: QUESTIONS.slice(0, 1) }), () =>
      HttpResponse.json(
        failure('VALIDATION_FAILED', 'Invalid request', {
          body: {
            issues: [{ path: ['form', 'answers', QUESTIONS[0]?.id], message: 'Not a company' }],
          },
        }),
        { status: 400 },
      ),
    );
    const { user } = renderRoute(BOOK);
    await fillRequired(user);
    await user.type(screen.getByLabelText(/^Company/), 'x');

    await user.click(screen.getByRole('button', { name: 'Book' }));

    expect(await screen.findByText('Not a company')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Please check the highlighted fields.');
    await waitFor(() => {
      expect(screen.getByLabelText(/^Company/)).toHaveFocus();
    });
  });

  it('goes to the owner redirect (https only) with the booking basics', async () => {
    serve(publicEventFixture({ redirectUrl: 'https://example.com/thanks?from=cal' }));
    const { user } = renderRoute(BOOK);
    await fillRequired(user);

    await user.click(screen.getByRole('button', { name: 'Book' }));

    await waitFor(() => {
      expect(leavePage).toHaveBeenCalledOnce();
    });
    const target = new URL(vi.mocked(leavePage).mock.calls[0]?.[0] ?? '');
    expect(target.origin + target.pathname).toBe('https://example.com/thanks');
    expect(Object.fromEntries(target.searchParams)).toEqual({
      from: 'cal',
      booking_uid: 'bk_abc123',
      start_time: SLOT,
      end_time: '2026-10-09T05:30:00Z',
      invitee_name: 'Ann Lee',
    });
  });

  it('sends a visitor without a chosen time back to the calendar', async () => {
    const { router } = renderRoute('/jane/intro/book?tz=Asia/Kolkata');

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/jane/intro');
    });
  });

  it('has no axe violations', async () => {
    serve(publicEventFixture({ questions: QUESTIONS, allowGuests: true, maxGuests: 3 }));
    const { container } = renderRoute(BOOK);
    await screen.findByLabelText('Name');

    expect((await axe(container)).violations).toEqual([]);
  });
});

describe('confirmation /booking/:uid/confirmed', () => {
  async function bookAndConfirm(booking = confirmation()) {
    serve(publicEventFixture(), () => HttpResponse.json(ok(booking), { status: 201 }));
    const view = renderRoute(BOOK);
    await fillRequired(view.user);
    await view.user.click(screen.getByRole('button', { name: 'Book' }));
    await screen.findByRole('heading', { name: 'You are scheduled' });
    return view;
  }

  it('says "Request sent" for an approval event, with no calendar links yet (Phase 12 M2)', async () => {
    serve(publicEventFixture({ requiresApproval: true }), () =>
      HttpResponse.json(ok(confirmation({ status: 'PENDING' })), { status: 201 }),
    );
    const view = renderRoute(BOOK);
    await fillRequired(view.user);
    await view.user.click(screen.getByRole('button', { name: 'Book' }));

    expect(await screen.findByRole('heading', { name: 'Request sent' })).toBeInTheDocument();
    expect(screen.getByText(/Jane Doe confirms each booking/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Google Calendar' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Withdraw the request' })).toBeInTheDocument();
  });

  it('shows the time in both zones, the place and add-to-calendar links', async () => {
    await bookAndConfirm(confirmation({ timeZone: 'America/New_York' }));

    expect(screen.getByText(/Friday, October 9, 2026, 01:00 – 01:30/)).toBeInTheDocument();
    expect(screen.getByText(/Friday, October 9, 2026, 10:30 – 11:00/)).toBeInTheDocument();
    expect(screen.getByText(/Jane Doe's time \(Asia\/Kolkata/)).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'https://meet.google.com/abc-defg-hij' }),
    ).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.getByRole('link', { name: 'Download .ics' })).toHaveAttribute(
      'href',
      'http://localhost:3100/api/v1/public/bookings/bk_abc123/ics?token=tok_ics',
    );
    const google = new URL(
      screen.getByRole('link', { name: 'Google Calendar' }).getAttribute('href') ?? '',
    );
    expect(google.searchParams.get('dates')).toBe('20261009T050000Z/20261009T053000Z');
    expect(google.searchParams.get('text')).toBe('Intro call with Jane Doe');
    expect(screen.getByRole('link', { name: 'Outlook' })).toHaveAttribute(
      'href',
      expect.stringContaining('startdt=2026-10-09T05%3A00%3A00Z') as unknown,
    );
    expect(screen.getByRole('link', { name: 'Reschedule or cancel' })).toHaveAttribute(
      'href',
      'http://localhost:5173/manage/tok_manage',
    );
  });

  it('keeps the details after a reload of the page in this tab', async () => {
    const { unmount } = await bookAndConfirm();
    unmount();

    renderRoute('/booking/bk_abc123/confirmed');

    expect(await screen.findByText('Intro call with Jane Doe')).toBeInTheDocument();
  });

  it('shows only a generic message when opened without the booking data', async () => {
    renderRoute('/booking/bk_other/confirmed');

    expect(
      await screen.findByText(/Booking confirmed. Check your email for the details/),
    ).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Download .ics' })).toBeNull();
  });

  it('has no axe violations', async () => {
    const { container } = await bookAndConfirm(confirmation({ timeZone: 'America/New_York' }));

    expect((await axe(container)).violations).toEqual([]);
  });
});
