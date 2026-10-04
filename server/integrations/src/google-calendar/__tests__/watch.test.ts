import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { ProviderPermissionError } from '../../errors';
import { createGoogleCalendarProvider } from '../calendar-provider';
import { GOOGLE_CALENDAR_BASE } from '../http';

const server = setupServer();
beforeAll(() => {
  server.listen({ onUnhandledRequest: 'error' });
});
afterEach(() => {
  server.resetHandlers();
});
afterAll(() => {
  server.close();
});

const auth = {
  getAccessToken: () => Promise.resolve('token'),
  forceRefresh: () => Promise.resolve('token'),
};
const provider = createGoogleCalendarProvider({ sleep: () => Promise.resolve() });
const CALENDAR = 'team#holidays@group.v.calendar.google.com';
const CHANNEL = '9f6f1f0e-2d1c-4a7b-8e5f-1c2d3e4f5a6b';
const request = {
  channelId: CHANNEL,
  token: 'secret-channel-token',
  address: 'https://api.example.com/api/v1/webhooks-in/google/calendar',
  ttlSeconds: 604_800,
};

describe('watchEvents (Phase 9 M1)', () => {
  it('posts a web_hook channel for the calendar and returns Google’s expiration', async () => {
    let body: unknown;
    server.use(
      http.post(
        `${GOOGLE_CALENDAR_BASE}/calendars/${encodeURIComponent(CALENDAR)}/events/watch`,
        async ({ request: req }) => {
          body = await req.json();
          return HttpResponse.json({
            kind: 'api#channel',
            id: CHANNEL,
            resourceId: 'resource-123',
            resourceUri: 'https://www.googleapis.com/calendar/v3/calendars/x/events',
            // Google caps the TTL: what it returns wins over what was asked for.
            expiration: '1760000000000',
          });
        },
      ),
    );

    const channel = await provider.watchEvents(auth, CALENDAR, request);

    expect(body).toEqual({
      id: CHANNEL,
      type: 'web_hook',
      address: request.address,
      token: request.token,
      params: { ttl: '604800' },
    });
    expect(channel).toEqual({ resourceId: 'resource-123', expiresAt: 1_760_000_000_000 });
  });

  it('maps Google errors (e.g. a calendar it will not watch)', async () => {
    server.use(
      http.post(`${GOOGLE_CALENDAR_BASE}/calendars/:id/events/watch`, () =>
        HttpResponse.json(
          { error: { errors: [{ reason: 'pushNotSupportedForRequestedResource' }] } },
          { status: 403 },
        ),
      ),
    );

    await expect(provider.watchEvents(auth, CALENDAR, request)).rejects.toBeInstanceOf(
      ProviderPermissionError,
    );
  });

  it('rejects an answer without a resource id or expiration', async () => {
    server.use(
      http.post(`${GOOGLE_CALENDAR_BASE}/calendars/:id/events/watch`, () =>
        HttpResponse.json({ id: CHANNEL }),
      ),
    );

    await expect(provider.watchEvents(auth, CALENDAR, request)).rejects.toThrow(/Channel/);
  });
});

describe('stopChannel', () => {
  it('posts the channel id and resource id', async () => {
    let body: unknown;
    server.use(
      http.post(`${GOOGLE_CALENDAR_BASE}/channels/stop`, async ({ request: req }) => {
        body = await req.json();
        return new HttpResponse(null, { status: 204 });
      }),
    );

    await provider.stopChannel(auth, { channelId: CHANNEL, resourceId: 'resource-123' });

    expect(body).toEqual({ id: CHANNEL, resourceId: 'resource-123' });
  });

  it.each([404, 410])('treats %i (already gone) as stopped', async (status) => {
    server.use(
      http.post(`${GOOGLE_CALENDAR_BASE}/channels/stop`, () =>
        HttpResponse.json({}, { status }),
      ),
    );

    await expect(
      provider.stopChannel(auth, { channelId: CHANNEL, resourceId: 'resource-123' }),
    ).resolves.toBeUndefined();
  });
});
