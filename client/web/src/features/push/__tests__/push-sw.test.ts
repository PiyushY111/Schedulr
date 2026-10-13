import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

/** Phase 10 M4: public/push-sw.js, run against a fake service-worker global. */
// Vitest runs from the package root (client/web); jsdom gives no file: import.meta.url.
const source = readFileSync(resolve(process.cwd(), 'public/push-sw.js'), 'utf8');
const ORIGIN = 'https://app.example.test';

type Listener = (event: Record<string, unknown>) => void;

function loadWorker(windows: { url: string; focus: () => Promise<unknown> }[] = []) {
  const listeners = new Map<string, Listener>();
  const self = {
    location: { origin: ORIGIN },
    addEventListener: vi.fn((type: string, listener: Listener) => listeners.set(type, listener)),
    registration: { showNotification: vi.fn(() => Promise.resolve()) },
    clients: {
      matchAll: vi.fn(() => Promise.resolve(windows)),
      openWindow: vi.fn(() => Promise.resolve(null)),
    },
  };
  // The worker is a plain script served as-is (no module): run its source against the fake `self`.
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  new Function('self', source)(self);
  const fire = async (type: string, event: Record<string, unknown>) => {
    let pending: Promise<unknown> = Promise.resolve();
    listeners.get(type)?.({
      ...event,
      waitUntil: (promise: Promise<unknown>) => {
        pending = promise;
      },
    });
    await pending;
  };
  return { self, listeners, fire };
}

const pushEvent = (payload: unknown) => ({ data: { json: () => payload } });

describe('push-sw.js', () => {
  it('listens only to push, notificationclick and pushsubscriptionchange (no fetch, no caching)', () => {
    const { listeners } = loadWorker();

    expect([...listeners.keys()].sort()).toEqual([
      'notificationclick',
      'push',
      'pushsubscriptionchange',
    ]);
    expect(source).not.toMatch(/caches\.|addEventListener\(['"]fetch/);
  });

  it('shows the notification with its tag, so a newer one replaces it', async () => {
    const { self, fire } = loadWorker();

    await fire(
      'push',
      pushEvent({
        title: 'New booking: Sam',
        body: 'Intro · Tue',
        url: '/app/bookings?booking=bk_1',
        tag: 'booking-bk_1',
      }),
    );

    expect(self.registration.showNotification).toHaveBeenCalledWith('New booking: Sam', {
      body: 'Intro · Tue',
      tag: 'booking-bk_1',
      data: { url: '/app/bookings?booking=bk_1' },
    });
  });

  it('ignores a push it cannot read', async () => {
    const { self, fire } = loadWorker();

    await fire('push', {
      data: {
        json: () => {
          throw new Error('not json');
        },
      },
    });
    await fire('push', { data: null });

    expect(self.registration.showNotification).not.toHaveBeenCalled();
  });

  it('opens a same-origin path on click', async () => {
    const { self, fire } = loadWorker();
    const close = vi.fn();

    await fire('notificationclick', {
      notification: { close, data: { url: '/app/bookings?booking=bk_1' } },
    });

    expect(close).toHaveBeenCalled();
    expect(self.clients.openWindow).toHaveBeenCalledWith(`${ORIGIN}/app/bookings?booking=bk_1`);
  });

  it('never opens another origin (falls back to the app)', async () => {
    const { self, fire } = loadWorker();

    await fire('notificationclick', {
      notification: { close: vi.fn(), data: { url: 'https://evil.test/x' } },
    });
    await fire('notificationclick', {
      notification: { close: vi.fn(), data: { url: '//evil.test/x' } },
    });

    expect(self.clients.openWindow).toHaveBeenNthCalledWith(1, `${ORIGIN}/app`);
    expect(self.clients.openWindow).toHaveBeenNthCalledWith(2, `${ORIGIN}/app`);
  });

  it('focuses an open app tab instead of opening a new one', async () => {
    const focus = vi.fn(() => Promise.resolve());
    const navigate = vi.fn(() => Promise.resolve());
    const { self, fire } = loadWorker([
      { url: `${ORIGIN}/app/calendar`, focus, navigate } as never,
    ]);

    await fire('notificationclick', {
      notification: { close: vi.fn(), data: { url: '/app/bookings?booking=bk_1' } },
    });

    expect(navigate).toHaveBeenCalledWith(`${ORIGIN}/app/bookings?booking=bk_1`);
    expect(focus).toHaveBeenCalled();
    expect(self.clients.openWindow).not.toHaveBeenCalled();
  });

  it('asks open app tabs to re-subscribe when the browser rotates the subscription', async () => {
    const postMessage = vi.fn();
    const { fire } = loadWorker([{ url: `${ORIGIN}/app`, focus: vi.fn(), postMessage } as never]);

    await fire('pushsubscriptionchange', {});

    expect(postMessage).toHaveBeenCalledWith({ type: 'push-subscription-change' });
  });
});
