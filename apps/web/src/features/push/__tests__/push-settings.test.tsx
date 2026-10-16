import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import { axe } from 'vitest-axe';

import { TEMPLATE_SLOTS } from '@scheduler/shared';
import type { PushDeviceView } from '@scheduler/shared';

import { API, ok } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';
import { base64UrlToBytes } from '../lib/browser-push.ts';

/** Phase 10 M4: Settings → Notifications → Browser notifications. */
const PATH = '/app/settings/notifications';
const KEY =
  'BHPn9-XjDujDUA_s-IJ0-qNPNzJGZ1_W2ngIPfybLBw8zkfCrX4uK48dDCaB2jzTBhrYnZSA79CfcWuHshiZadI';
const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/this-device';
const JSON_SUBSCRIPTION = {
  endpoint: ENDPOINT,
  expirationTime: null,
  keys: { p256dh: 'p'.repeat(87), auth: 'a'.repeat(22) },
};

const device = (id: string, endpoint: string): PushDeviceView => ({
  id,
  endpoint,
  userAgent: 'Mozilla/5.0 (Macintosh) Firefox/131.0',
  lastSuccessAt: '2026-10-06T09:00:00.000Z',
  createdAt: '2026-10-01T09:00:00.000Z',
});

interface FakeBrowser {
  permission: NotificationPermission;
  subscription: {
    endpoint: string;
    toJSON: () => unknown;
    unsubscribe: () => Promise<boolean>;
  } | null;
  register: Mock<() => Promise<unknown>>;
  subscribe: Mock<() => Promise<unknown>>;
  requestPermission: Mock<() => Promise<NotificationPermission>>;
  /** `navigator.serviceWorker.addEventListener` (the layout listens for `message`). */
  listen: Mock<(type: string, listener: (event: { data: unknown }) => void) => void>;
}

/** A browser with the Push API (permission and subscription are mutable per test). */
function installPushApi(initial: Partial<Pick<FakeBrowser, 'permission'>> = {}): FakeBrowser {
  const browser: FakeBrowser = {
    permission: initial.permission ?? 'default',
    subscription: null,
    register: vi.fn<() => Promise<unknown>>(),
    subscribe: vi.fn<() => Promise<unknown>>(),
    requestPermission: vi.fn<() => Promise<NotificationPermission>>(),
    listen: vi.fn(),
  };
  const makeSubscription = () => ({
    endpoint: ENDPOINT,
    toJSON: () => JSON_SUBSCRIPTION,
    unsubscribe: vi.fn(() => {
      browser.subscription = null;
      return Promise.resolve(true);
    }),
  });
  const pushManager = {
    getSubscription: () => Promise.resolve(browser.subscription),
    subscribe: browser.subscribe.mockImplementation(() => {
      browser.subscription = makeSubscription();
      return Promise.resolve(browser.subscription);
    }),
  };
  const registration = { pushManager };
  browser.register.mockImplementation(() => Promise.resolve(registration));
  browser.requestPermission.mockImplementation(() => {
    browser.permission = 'granted';
    return Promise.resolve('granted');
  });
  Object.defineProperty(window.navigator, 'serviceWorker', {
    configurable: true,
    value: {
      register: browser.register,
      getRegistration: () => Promise.resolve(registration),
      addEventListener: browser.listen,
      removeEventListener: vi.fn(),
    },
  });
  vi.stubGlobal('PushManager', vi.fn());
  vi.stubGlobal('Notification', {
    get permission() {
      return browser.permission;
    },
    requestPermission: browser.requestPermission,
  });
  return browser;
}

const sent: { method: string; path: string; body: unknown }[] = [];

function serve({
  publicKey = KEY,
  devices = [],
}: { publicKey?: string | null; devices?: PushDeviceView[] } = {}) {
  sent.length = 0;
  let current = devices;
  const record = async (request: Request, path: string) => {
    const text = await request.text();
    sent.push({ method: request.method, path, body: text === '' ? undefined : JSON.parse(text) });
  };
  server.use(
    http.get(`${API}/notification-templates`, () =>
      HttpResponse.json(
        ok({
          items: TEMPLATE_SLOTS.map((slot) => ({
            ...slot,
            global: null,
            eventOverrides: 0,
            lastFallbackAt: null,
          })),
          eventTemplates: [],
        }),
      ),
    ),
    http.get(`${API}/push/public-key`, () => HttpResponse.json(ok({ publicKey }))),
    http.get(`${API}/push/subscriptions`, () => HttpResponse.json(ok(current))),
    http.post(`${API}/push/subscriptions`, async ({ request }) => {
      await record(request, 'subscriptions');
      current = [...current.filter((d) => d.endpoint !== ENDPOINT), device('this', ENDPOINT)];
      return HttpResponse.json(ok(device('this', ENDPOINT)), { status: 201 });
    }),
    http.delete(`${API}/push/subscriptions`, async ({ request }) => {
      await record(request, 'subscriptions');
      current = current.filter((d) => d.endpoint !== ENDPOINT);
      return new HttpResponse(null, { status: 204 });
    }),
    http.delete(`${API}/push/subscriptions/:id`, async ({ request, params }) => {
      await record(request, `subscriptions/${String(params.id)}`);
      current = current.filter((d) => d.id !== params.id);
      return new HttpResponse(null, { status: 204 });
    }),
    http.post(`${API}/push/test`, async ({ request }) => {
      await record(request, 'test');
      return HttpResponse.json(ok({ queued: true }), { status: 202 });
    }),
  );
}

const section = () => screen.findByRole('region', { name: 'Browser notifications' });

beforeEach(() => {
  serve();
});

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(window.navigator, 'serviceWorker');
});

describe('base64UrlToBytes', () => {
  it('decodes the VAPID public key to the 65-byte point PushManager wants', () => {
    const bytes = base64UrlToBytes(KEY);

    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(bytes).toHaveLength(65);
    expect(bytes[0]).toBe(4);
  });
});

describe('browser notifications', () => {
  it('explains when the browser cannot show notifications', async () => {
    renderRoute(PATH);

    expect(
      await within(await section()).findByText(/this browser can’t show notifications/i),
    ).toBeInTheDocument();
  });

  it('explains when the server has no push keys', async () => {
    installPushApi();
    serve({ publicKey: null });
    renderRoute(PATH);

    expect(
      await within(await section()).findByText(/aren’t set up on this server/i),
    ).toBeInTheDocument();
  });

  it('asks for permission on click, subscribes with the server key under /app/ and saves it', async () => {
    const browser = installPushApi();
    const { user } = renderRoute(PATH);
    const region = await section();

    await user.click(
      await within(region).findByRole('button', { name: 'Enable browser notifications' }),
    );

    expect(browser.requestPermission).toHaveBeenCalled();
    expect(browser.register).toHaveBeenCalledWith('/push-sw.js', { scope: '/app/' });
    expect(browser.subscribe).toHaveBeenCalledWith({
      userVisibleOnly: true,
      applicationServerKey: base64UrlToBytes(KEY),
    });
    await waitFor(() => {
      expect(sent).toEqual([{ method: 'POST', path: 'subscriptions', body: JSON_SUBSCRIPTION }]);
    });
    expect(await within(region).findByText('On for this browser')).toBeInTheDocument();
  });

  it('tells the owner how to unblock when permission was denied', async () => {
    installPushApi({ permission: 'denied' });
    renderRoute(PATH);

    expect(
      await within(await section()).findByText(/blocked in this browser’s site settings/i),
    ).toBeInTheDocument();
  });

  it('sends a test push and turns notifications off again', async () => {
    const browser = installPushApi({ permission: 'granted' });
    browser.subscription = {
      endpoint: ENDPOINT,
      toJSON: () => JSON_SUBSCRIPTION,
      unsubscribe: vi.fn(() => {
        browser.subscription = null;
        return Promise.resolve(true);
      }),
    };
    serve({ devices: [device('this', ENDPOINT)] });
    const { user } = renderRoute(PATH);
    const region = await section();

    await user.click(await within(region).findByRole('button', { name: 'Send test' }));
    await user.click(within(region).getByRole('button', { name: 'Turn off' }));

    await waitFor(() => {
      expect(sent.map(({ method, path }) => `${method} ${path}`)).toEqual([
        'POST test',
        'DELETE subscriptions',
      ]);
    });
    expect(sent[1]?.body).toEqual({ endpoint: ENDPOINT });
    expect(
      await within(region).findByRole('button', { name: 'Enable browser notifications' }),
    ).toBeInTheDocument();
  });

  it('lists devices and removes another one', async () => {
    installPushApi({ permission: 'granted' });
    serve({ devices: [device('other', 'https://push.example.test/other')] });
    const { user } = renderRoute(PATH);
    const devices = await screen.findByRole('list', { name: 'Devices' });

    await user.click(within(devices).getByRole('button', { name: /Remove Firefox on macOS/ }));

    await waitFor(() => {
      expect(sent).toEqual([{ method: 'DELETE', path: 'subscriptions/other', body: undefined }]);
    });
  });

  it('has no accessibility violations', async () => {
    installPushApi();
    const { container } = renderRoute(PATH);
    await within(await section()).findByRole('button', { name: 'Enable browser notifications' });

    expect((await axe(container)).violations).toEqual([]);
  });
});

describe('subscription re-sync (owner layout)', () => {
  const subscribed = (browser: FakeBrowser) => {
    browser.subscription = {
      endpoint: ENDPOINT,
      toJSON: () => JSON_SUBSCRIPTION,
      unsubscribe: vi.fn(() => Promise.resolve(true)),
    };
  };

  it('sends this browser’s subscription again when the server no longer has it', async () => {
    const browser = installPushApi({ permission: 'granted' });
    subscribed(browser);
    serve({ devices: [] });

    renderRoute(PATH);

    await waitFor(() => {
      expect(sent).toEqual([{ method: 'POST', path: 'subscriptions', body: JSON_SUBSCRIPTION }]);
    });
  });

  it('re-subscribes when the service worker reports a changed subscription', async () => {
    const browser = installPushApi({ permission: 'granted' });
    subscribed(browser);
    serve({ devices: [device('this', ENDPOINT)] });
    renderRoute(PATH);
    await waitFor(() => {
      expect(browser.listen).toHaveBeenCalledWith('message', expect.any(Function));
    });
    const onMessage = browser.listen.mock.calls[0]?.[1];

    onMessage?.({ data: { type: 'push-subscription-change' } });

    await waitFor(() => {
      expect(sent).toEqual([{ method: 'POST', path: 'subscriptions', body: JSON_SUBSCRIPTION }]);
    });
    expect(browser.subscribe).toHaveBeenCalledWith({
      userVisibleOnly: true,
      applicationServerKey: base64UrlToBytes(KEY),
    });
  });
});
