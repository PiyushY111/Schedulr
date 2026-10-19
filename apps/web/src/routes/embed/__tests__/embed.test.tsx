import { renderHook, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { BookingConfirmation } from '@scheduler/shared';

import { leavePage, leaveTopPage } from '../../../features/booking/lib/leave-page.ts';
import { useEmbedBridge } from '../../../features/embed/use-embed-bridge.ts';
import { API, ok, publicEventFixture } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';

/** Phase 12 M4: booking pages inside an embed, and their side of the postMessage protocol. */
vi.mock('../../../lib/clock.ts', () => ({ now: () => Date.UTC(2026, 9, 7, 12) }));
vi.mock('../../../features/booking/lib/leave-page.ts', () => ({
  leavePage: vi.fn(),
  leaveTopPage: vi.fn(() => true),
}));

const HOST = 'https://host.example';
const SLOT = '2026-10-09T05:00:00Z';
const confirmation: BookingConfirmation = {
  uid: 'bk_embed1',
  status: 'CONFIRMED',
  startUtc: SLOT,
  endUtc: '2026-10-09T05:30:00Z',
  timeZone: 'Asia/Kolkata',
  title: 'Intro call with Jane Doe',
  location: { kind: 'google_meet', label: 'Google Meet', text: 'Google Meet', href: null },
  manageUrl: 'http://localhost:5173/manage/tok_manage',
  icsUrl: null,
  redirectUrl: null,
};

/** The window above the frame: what the page posts, and where it can be told things from. */
const parent = { postMessage: vi.fn() };

beforeEach(() => {
  parent.postMessage.mockClear();
  vi.mocked(leavePage).mockClear();
  vi.mocked(leaveTopPage).mockClear();
  Object.defineProperty(window, 'parent', { value: parent, configurable: true });
  document.documentElement.classList.remove('dark');
  server.use(
    http.get(`${API}/public/jane/intro`, () => HttpResponse.json(ok(publicEventFixture()))),
    http.get(`${API}/public/jane/intro/slots`, () =>
      HttpResponse.json(ok({ timeZone: 'UTC', duration: 30, days: [] })),
    ),
    http.post(`${API}/public/bookings/jane/intro`, () =>
      HttpResponse.json(ok(confirmation), { status: 201 }),
    ),
  );
});

afterEach(() => {
  Object.defineProperty(window, 'parent', { value: window, configurable: true });
});

const posted = () =>
  parent.postMessage.mock.calls.map(([message, origin]) => ({ message, origin }));

async function bookFrom(path: string) {
  const view = renderRoute(path);
  await view.user.type(await screen.findByLabelText('Name'), 'Ann Lee');
  await view.user.type(screen.getByLabelText('Email'), 'ann@example.com');
  await view.user.click(screen.getByRole('button', { name: 'Book' }));
  return view;
}

const BOOK = `/embed/jane/intro/book?slot=${SLOT}&tz=Asia/Kolkata&duration=30&fmt=24&embed_host=${encodeURIComponent(HOST)}`;

describe('/embed/:username/:eventSlug', () => {
  it('shows the booking page without the app’s header and footer, and says ready to the host only', async () => {
    renderRoute(`/embed/jane/intro?embed_host=${encodeURIComponent(HOST)}`);

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Intro call' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Schedulr home' })).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'Legal' })).toBeNull();
    expect(posted()).toContainEqual({
      message: { source: 'scheduler-embed', v: 1, type: 'ready' },
      origin: HOST,
    });
  });

  it('sends nothing at all with an invalid embed_host', async () => {
    renderRoute('/embed/jane/intro?embed_host=*');

    await screen.findByRole('heading', { level: 1, name: 'Intro call' });
    expect(parent.postMessage).not.toHaveBeenCalled();
  });

  it('hides the event details and applies the host’s theme', async () => {
    renderRoute('/embed/jane/intro?hide_details=1&theme=dark');

    // The calendar is up: the page loaded, without its details column.
    expect(await screen.findByRole('grid', { name: 'October 2026' })).toBeInTheDocument();
    await waitFor(() => {
      expect(document.documentElement.classList.contains('dark')).toBe(true);
    });
    expect(screen.queryByRole('heading', { level: 1, name: 'Intro call' })).toBeNull();
  });

  it('turns prefill_* into the form’s own prefill', async () => {
    const { router } = renderRoute(
      `/embed/jane/intro/book?slot=${SLOT}&tz=UTC&duration=30&prefill_name=Sam%20Lee&prefill_email=sam%40x.dev`,
    );

    expect(await screen.findByLabelText('Name')).toHaveValue('Sam Lee');
    expect(screen.getByLabelText('Email')).toHaveValue('sam@x.dev');
    expect(router.state.location.search).not.toContain('prefill_');
  });
});

describe('after booking in an embed', () => {
  it('tells the host booking.completed with no personal data and shows the confirmation inside', async () => {
    const { router } = await bookFrom(BOOK);

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/embed/booking/bk_embed1/confirmed');
    });
    expect(posted()).toContainEqual({
      message: {
        source: 'scheduler-embed',
        v: 1,
        type: 'booking.completed',
        payload: {
          bookingUid: 'bk_embed1',
          eventSlug: 'intro',
          startUtc: SLOT,
          status: 'CONFIRMED',
        },
      },
      origin: HOST,
    });
    expect(JSON.stringify(posted())).not.toMatch(/ann@example\.com|Ann Lee/);
    expect(await screen.findByRole('link', { name: 'Reschedule or cancel' })).toHaveAttribute(
      'target',
      '_blank',
    );
  });

  it('stays in the frame despite the event’s redirect, unless the host asked for the top window', async () => {
    server.use(
      http.get(`${API}/public/jane/intro`, () =>
        HttpResponse.json(ok(publicEventFixture({ redirectUrl: 'https://example.com/thanks' }))),
      ),
    );

    const plain = await bookFrom(BOOK);
    await waitFor(() => {
      expect(plain.router.state.location.pathname).toBe('/embed/booking/bk_embed1/confirmed');
    });
    expect(leavePage).not.toHaveBeenCalled();
    expect(leaveTopPage).not.toHaveBeenCalled();
    plain.unmount();

    await bookFrom(`${BOOK}&redirect=top`);
    await waitFor(() => {
      expect(leaveTopPage).toHaveBeenCalledWith(
        expect.stringContaining('https://example.com/thanks'),
      );
    });
  });
});

describe('?embed=1 on a booking link', () => {
  it('opens the embed page, keeping the other params', async () => {
    const { router } = renderRoute('/jane/intro?embed=1&name=Sam&tz=UTC');

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/embed/jane/intro');
    });
    expect(new URLSearchParams(router.state.location.search).get('name')).toBe('Sam');
    expect(router.state.location.search).not.toContain('embed=1');
  });
});

describe('useEmbedBridge resize', () => {
  it('posts at most once per frame, and only when the height changes by 4 px or more', () => {
    let notify: () => void = () => undefined;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          notify = callback;
        }
        observe = vi.fn();
        disconnect = vi.fn();
      },
    );
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      callback(0);
      return 1;
    });
    let height = 600;
    const element = document.createElement('div');
    element.getBoundingClientRect = () => ({ height }) as DOMRect;
    const root = { current: element };

    renderHook(() => {
      useEmbedBridge(HOST, root, () => undefined);
    });
    for (const next of [600, 602, 640, 641, 700]) {
      height = next;
      React.act(() => {
        notify();
      });
    }

    const sizes = posted()
      .map(({ message }) => message as { type: string; height?: number })
      .filter((message) => message.type === 'resize')
      .map((message) => message.height);
    expect(sizes).toEqual([600, 640, 700]);
    vi.unstubAllGlobals();
  });

  it('accepts a close request only from the parent window at the host origin', () => {
    const onClose = vi.fn();
    renderHook(() => {
      useEmbedBridge(HOST, { current: null }, onClose);
    });
    const close = { source: 'scheduler-host', v: 1, type: 'close-request' };

    window.dispatchEvent(
      new MessageEvent('message', {
        data: close,
        origin: 'https://evil.example',
        source: parent as unknown as Window,
      }),
    );
    window.dispatchEvent(
      new MessageEvent('message', { data: close, origin: HOST, source: window }),
    );
    window.dispatchEvent(
      new MessageEvent('message', {
        data: close,
        origin: HOST,
        source: parent as unknown as Window,
      }),
    );

    expect(onClose).toHaveBeenCalledOnce();
  });
});
