import { describe, expect, it, vi } from 'vitest';

import { fromIsoUtc, HOUR_MS } from '@scheduler/scheduling';
import type { PublicEventPage, SnippetCreate } from '@scheduler/shared';

import { fixedClock } from '../../../lib/clock';
import { AppError } from '../../../lib/errors';
import type { SlotEventType } from '../../availability/repository';
import type { DurableHold } from '../../holds/durable.repository';
import type { HoldRequest } from '../../holds/durable.service';
import type { NewShareSnippet, SnippetWithContext } from '../repository';
import { createShareSnippetService } from '../service';
import { signSnippetToken, snippetKeyringOf } from '../signing';

/** Phase 11 M6: the snippet rules, against fakes (the HTTP suite covers the database). */

const NOW = fromIsoUtc('2026-10-14T06:00:00Z');
const OWNER = 'owner-1';
const EVENT_ID = '9b2f7a1c-3d4e-4f50-8a6b-7c8d9e0f1a2b';
const SNIPPET_ID = '1e2d3c4b-5a69-4788-9a0b-c1d2e3f4a5b6';
const keyring = snippetKeyringOf({ secret: 's'.repeat(40), version: 1 });

const EVENT: SlotEventType = {
  id: EVENT_ID,
  ownerId: OWNER,
  durations: [30, 60],
  defaultDuration: 30,
  weekStart: 'MONDAY',
  secret: false,
  kind: 'ONE_ON_ONE',
  hosts: [OWNER],
  settings: {} as SlotEventType['settings'],
};

const INPUT: SnippetCreate = {
  eventTypeId: EVENT_ID,
  // Out of order on purpose: links are numbered in time order.
  slots: [
    { startUtc: '2026-10-16T09:00:00Z', durationMin: 30 },
    { startUtc: '2026-10-15T05:00:00Z', durationMin: 30 },
    { startUtc: '2026-10-15T09:00:00Z', durationMin: 30 },
  ],
  timeZone: 'Asia/Kolkata',
  hold: false,
};

const PAGE = {
  host: { username: 'asha', name: 'Asha Rao' },
  event: { slug: 'intro', title: 'Intro call' },
} as unknown as PublicEventPage;

function recordOf(snippet: NewShareSnippet, overrides: Partial<SnippetWithContext> = {}) {
  return {
    ...snippet,
    slots: snippet.slots as SnippetWithContext['slots'],
    bookingId: null,
    revokedAt: null,
    createdAt: NOW,
    eventTitle: 'Intro <call>',
    eventSlug: 'intro',
    eventLive: true,
    ownerUsername: 'asha',
    bookingUid: null,
    ...overrides,
  } satisfies SnippetWithContext;
}

/** A stored snippet with three 30-minute times. */
const STORED = recordOf({
  id: SNIPPET_ID,
  ownerId: OWNER,
  eventTypeId: EVENT_ID,
  slots: [
    { startUtc: '2026-10-15T05:00:00Z', endUtc: '2026-10-15T05:30:00Z', durationMin: 30 },
    { startUtc: '2026-10-15T09:00:00Z', endUtc: '2026-10-15T09:30:00Z', durationMin: 30 },
    { startUtc: '2026-10-16T09:00:00Z', endUtc: '2026-10-16T09:30:00Z', durationMin: 30 },
  ],
  timeZone: 'Asia/Kolkata',
  holdUntil: NOW + 24 * HOUR_MS,
  expiresAt: fromIsoUtc('2026-10-16T09:00:00Z'),
});

const tokenFor = (index: number, expiresAt = STORED.expiresAt) =>
  signSnippetToken({ snippetId: SNIPPET_ID, index, expiresAt }, keyring);

interface SetupOptions {
  /** ISO start → what `availability.check` answers (default 'ok'). */
  outcomes?: Record<string, string>;
  holdError?: Error | null;
  stored?: SnippetWithContext | null;
  now?: number;
  activeHolds?: DurableHold[];
}

function setup({
  outcomes = {},
  holdError = null,
  stored = STORED,
  now = NOW,
  activeHolds = [],
}: SetupOptions = {}) {
  let current = stored;
  const repository = {
    findShareableEvent: vi.fn(() =>
      Promise.resolve({
        id: EVENT_ID,
        title: 'Intro <call>',
        slug: 'intro',
        ownerUsername: 'asha',
      }),
    ),
    create: vi.fn((snippet: NewShareSnippet) => {
      current = recordOf(snippet);
      return Promise.resolve(current);
    }),
    discard: vi.fn(() => Promise.resolve()),
    findById: vi.fn(() => Promise.resolve(current)),
    findOwned: vi.fn(() => Promise.resolve(current)),
    list: vi.fn(() => Promise.resolve(current === null ? [] : [current])),
    revoke: vi.fn(() => {
      if (current !== null) current = { ...current, revokedAt: now };
      return Promise.resolve(true);
    }),
  };
  const availability = {
    eventTypeFor: vi.fn(() => Promise.resolve(EVENT)),
    check: vi.fn((_event: SlotEventType, start: number) =>
      Promise.resolve((outcomes[new Date(start).toISOString()] as 'ok' | undefined) ?? 'ok'),
    ),
    nextSlots: vi.fn(() =>
      Promise.resolve([
        { start: fromIsoUtc('2026-10-17T05:00:00Z'), end: fromIsoUtc('2026-10-17T05:30:00Z') },
      ]),
    ),
    eventSlots: vi.fn(() => Promise.resolve({ timeZone: 'UTC', days: [] })),
  };
  const holds = {
    create: vi.fn((_ownerId: string, requests: readonly HoldRequest[]) =>
      holdError === null
        ? Promise.resolve(requests.map(() => ({}) as DurableHold))
        : Promise.reject(holdError),
    ),
    releaseBySource: vi.fn(() => Promise.resolve(2)),
    activeFor: vi.fn(() => Promise.resolve(activeHolds)),
  };
  const publicPages = { eventById: vi.fn(() => Promise.resolve(PAGE)) };
  const service = createShareSnippetService({
    repository,
    availability: availability as never,
    holds,
    publicPages,
    keyring,
    clock: fixedClock(now),
    webUrl: 'https://app.example.com/',
  });
  return { service, repository, availability, holds, publicPages };
}

const codeOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    return error instanceof AppError ? { status: error.status, code: error.code } : error;
  }
  throw new Error('Expected a rejection');
};

describe('creating a snippet', () => {
  it('signs one link per time, in time order, and renders the email both ways', async () => {
    const { service, repository } = setup({ stored: null });

    const created = await service.create(OWNER, INPUT);

    expect(created.links.map((link) => link.startUtc)).toEqual([
      '2026-10-15T05:00:00Z',
      '2026-10-15T09:00:00Z',
      '2026-10-16T09:00:00Z',
    ]);
    expect(created.links.map((link) => link.index)).toEqual([0, 1, 2]);
    for (const link of created.links) {
      expect(link.url).toMatch(/^https:\/\/app\.example\.com\/q\/[\w-]+\.[\w-]{43}$/);
      expect(created.html).toContain(`href="${link.url}"`);
      expect(created.text).toContain(link.url);
    }
    expect(created.html).toContain('Intro &lt;call&gt;');
    expect(created.html).toContain('https://app.example.com/asha/intro');
    expect(repository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        id: created.snippetId,
        holdUntil: null,
        expiresAt: fromIsoUtc('2026-10-16T09:00:00Z'),
      }),
    );
  });

  it('holds each time until min(now + 24 h, its start), without any job', async () => {
    const { service, holds, repository } = setup({ stored: null });

    const created = await service.create(OWNER, { ...INPUT, hold: true });

    const requests = holds.create.mock.calls[0]?.[1] ?? [];
    expect(requests.map((request) => [request.optionRef, request.expiresAt])).toEqual([
      ['0', fromIsoUtc('2026-10-15T05:00:00Z')],
      ['1', NOW + 24 * HOUR_MS],
      ['2', NOW + 24 * HOUR_MS],
    ]);
    expect(requests.every((request) => request.source === 'SNIPPET')).toBe(true);
    expect(requests.every((request) => request.sourceId === created.snippetId)).toBe(true);
    expect(repository.create).toHaveBeenCalledWith(
      expect.objectContaining({ holdUntil: NOW + 24 * HOUR_MS }),
    );
  });

  it('refuses times that are not free with 409 naming them, creating nothing', async () => {
    const { service, repository } = setup({
      stored: null,
      outcomes: { '2026-10-15T09:00:00.000Z': 'held' },
    });

    const error = await service.create(OWNER, INPUT).catch((caught: unknown) => caught);

    expect(error).toMatchObject({
      status: 409,
      code: 'SLOT_UNAVAILABLE',
      details: { unavailable: [{ startUtc: '2026-10-15T09:00:00Z', reason: 'held' }] },
    });
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('undoes the snippet when the holds cannot be taken', async () => {
    const taken = new AppError('SLOT_HELD', 409, 'This time is already held');
    const { service, repository } = setup({ stored: null, holdError: taken });

    await expect(service.create(OWNER, { ...INPUT, hold: true })).rejects.toBe(taken);
    expect(repository.discard).toHaveBeenCalledWith(OWNER, expect.any(String));
  });

  it.each([
    ['a past time', [{ startUtc: '2026-10-14T05:00:00Z', durationMin: 30 }]],
    ['overlapping times', [{ startUtc: '2026-10-15T05:15:00Z', durationMin: 30 }]],
    [
      'a duration the event does not offer',
      [{ startUtc: '2026-10-18T05:00:00Z', durationMin: 45 }],
    ],
    ['mixed durations', [{ startUtc: '2026-10-18T05:00:00Z', durationMin: 60 }]],
  ])('refuses %s with 400', async (_name, extra) => {
    const { service } = setup({ stored: null });

    const outcome = await codeOf(
      service.create(OWNER, { ...INPUT, slots: [...INPUT.slots.slice(0, 2), ...extra] }),
    );

    expect(outcome).toEqual({ status: 400, code: 'VALIDATION_FAILED' });
  });

  it('refuses an event that is not one of the owner’s active ones', async () => {
    const { service, repository } = setup({ stored: null });
    repository.findShareableEvent.mockResolvedValueOnce(null as never);

    expect(await codeOf(service.create(OWNER, INPUT))).toEqual({
      status: 400,
      code: 'VALIDATION_FAILED',
    });
  });
});

describe('the public /q/:token page', () => {
  it('shows an available time and never books, holds or releases anything', async () => {
    const { service, holds, repository } = setup();

    for (let visit = 0; visit < 50; visit += 1) {
      const page = await service.page(tokenFor(1));
      expect(page.snippet).toMatchObject({
        status: 'available',
        alternatives: [],
        slot: { index: 1, startUtc: '2026-10-15T09:00:00Z', durationMin: 30 },
        eventUrl: 'https://app.example.com/asha/intro',
      });
    }
    expect(holds.create).not.toHaveBeenCalled();
    expect(holds.releaseBySource).not.toHaveBeenCalled();
    expect(repository.revoke).not.toHaveBeenCalled();
  });

  it('leaves this snippet’s own holds out of the check', async () => {
    const own = { id: 'hold-own', source: 'SNIPPET', sourceId: SNIPPET_ID } as DurableHold;
    const other = { id: 'hold-poll', source: 'POLL', sourceId: 'poll-1' } as DurableHold;
    const { service, availability } = setup({ activeHolds: [own, other] });

    await service.page(tokenFor(0));

    expect(availability.check).toHaveBeenCalledWith(EVENT, expect.any(Number), 30, {
      excludeHoldIds: ['hold-own'],
    });
  });

  it.each([
    ['taken', { outcomes: { '2026-10-15T09:00:00.000Z': 'taken' } }],
    ['used', { stored: { ...STORED, bookingId: 'booking-1' } }],
    ['revoked', { stored: { ...STORED, revokedAt: NOW - 1 } }],
    ['past', { now: fromIsoUtc('2026-10-15T09:30:00Z') }],
  ] as const)('falls back to alternatives when the time is %s', async (status, options) => {
    const { service } = setup(options);

    const page = await service.page(tokenFor(1));

    expect(page.snippet.status).toBe(status);
    expect(page.snippet.alternatives).toEqual([
      { startUtc: '2026-10-17T05:00:00Z', endUtc: '2026-10-17T05:30:00Z' },
    ]);
  });

  it('refuses a tampered token without reading the database', async () => {
    const { service, repository } = setup();
    const token = tokenFor(1);

    const outcome = await codeOf(
      service.page(`${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`),
    );

    expect(outcome).toEqual({ status: 410, code: 'SNIPPET_INVALID' });
    expect(repository.findById).not.toHaveBeenCalled();
  });

  it('answers an expired link with the event page to fall back on', async () => {
    const { service } = setup({ now: STORED.expiresAt + 1 });

    const error = await service.page(tokenFor(1)).catch((caught: unknown) => caught);

    expect(error).toMatchObject({
      status: 410,
      code: 'SNIPPET_INVALID',
      details: { eventUrl: 'https://app.example.com/asha/intro' },
    });
  });

  it('refuses an index the snippet does not have', async () => {
    const { service } = setup();

    expect(await codeOf(service.page(tokenFor(4)))).toEqual({
      status: 410,
      code: 'SNIPPET_INVALID',
    });
  });
});

describe('revoking', () => {
  it('releases the holds and is idempotent', async () => {
    const { service, holds } = setup();

    const first = await service.revoke(OWNER, SNIPPET_ID);
    const again = await service.revoke(OWNER, SNIPPET_ID);

    expect(first.state).toBe('revoked');
    expect(again.state).toBe('revoked');
    expect(holds.releaseBySource).toHaveBeenCalledWith(OWNER, 'SNIPPET', SNIPPET_ID);
  });

  it('refuses a snippet that already booked', async () => {
    const { service } = setup({ stored: { ...STORED, bookingId: 'booking-1' } });

    expect(await codeOf(service.revoke(OWNER, SNIPPET_ID))).toEqual({
      status: 409,
      code: 'CONFLICT',
    });
  });
});

describe('resolving for a booking', () => {
  it('returns the signed time and the event', async () => {
    const { service } = setup();

    const resolved = await service.resolveForBooking(tokenFor(2));

    expect(resolved).toMatchObject({
      id: SNIPPET_ID,
      index: 2,
      state: 'active',
      slot: { start: fromIsoUtc('2026-10-16T09:00:00Z'), durationMin: 30 },
      username: 'asha',
      slug: 'intro',
    });
  });

  it('leaves the state to the booking (an idempotent replay may follow)', async () => {
    const { service } = setup({ stored: { ...STORED, bookingId: 'booking-1' } });

    expect((await service.resolveForBooking(tokenFor(0))).state).toBe('booked');
  });
});

describe('listing', () => {
  it('shows each snippet with its links again', async () => {
    const { service } = setup();

    const page = await service.list(OWNER, {});

    expect(page.nextCursor).toBeNull();
    expect(page.items[0]).toMatchObject({ id: SNIPPET_ID, state: 'active' });
    expect(page.items[0]?.links[1]?.url).toBe(`https://app.example.com/q/${tokenFor(1)}`);
  });

  it('refuses a bad cursor', async () => {
    const { service } = setup();

    expect(await codeOf(service.list(OWNER, { cursor: 'nope' }))).toEqual({
      status: 400,
      code: 'VALIDATION_FAILED',
    });
  });
});
