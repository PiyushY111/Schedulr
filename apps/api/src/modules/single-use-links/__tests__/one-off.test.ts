import { describe, expect, it, vi } from 'vitest';

import { fromIsoUtc, toIsoUtc } from '@scheduler/scheduling';
import type { OneOffCreate, PublicEventPage } from '@scheduler/shared';
import { createTokenCipher } from '@scheduler/shared/crypto';

import { fixedClock } from '../../../lib/clock';
import { ValidationError } from '../../../lib/errors';
import type { SlotEventType } from '../../availability/repository';
import type {
  LinkWithContext,
  NewOneOffEvent,
  NewSingleUseLink,
  SingleUseLinkRepository,
} from '../repository';
import { createSingleUseLinkService } from '../service';

/** Phase 11 M3: one-off meetings are single-use links with their own event and windows. */

const NOW = fromIsoUtc('2026-10-14T12:00:00Z');
const OWNER = 'owner-1';
const BASE_ID = '6f1c0d1e-4b8a-4c51-9f0e-3f3c2a1b0c9d';
const HIDDEN_ID = 'hidden-1';
const cipher = createTokenCipher({ activeKeyId: 1, keys: new Map([[1, Buffer.alloc(32, 7)]]) });

const at = (iso: string) => fromIsoUtc(iso);
const window = (start: string, end: string) => ({ startUtc: start, endUtc: end });

const INPUT: OneOffCreate = {
  title: 'Coffee with Priya',
  durationMin: 60,
  location: { kind: 'in_person', address: 'Blue Tokai, Indiranagar' },
  windows: [window('2026-10-20T04:00:00Z', '2026-10-20T07:00:00Z')],
};

const EVENT: SlotEventType = {
  id: HIDDEN_ID,
  ownerId: OWNER,
  durations: [60],
  defaultDuration: 60,
  weekStart: 'MONDAY',
  secret: false,
  kind: 'ONE_ON_ONE',
  hosts: [OWNER],
  settings: {} as SlotEventType['settings'],
};

function linkFrom(row: Omit<NewSingleUseLink, 'eventTypeId' | 'kind'>): LinkWithContext {
  return {
    ...row,
    eventTypeId: HIDDEN_ID,
    kind: 'ONE_OFF',
    windows: row.windows as LinkWithContext['windows'],
    usedAt: null,
    bookingId: null,
    revokedAt: null,
    createdAt: NOW,
    eventTitle: 'Coffee with Priya',
    eventSlug: 'hidden-abc',
    eventLive: true,
    ownerUsername: 'asha',
    ownerTimeZone: 'Asia/Kolkata',
    bookingUid: null,
  };
}

function setup({ meetReady = true } = {}) {
  let stored: LinkWithContext | null = null;
  const repository = {
    create: vi.fn(),
    createOneOff: vi.fn(
      (_event: NewOneOffEvent, row: Omit<NewSingleUseLink, 'eventTypeId' | 'kind'>) => {
        stored = linkFrom(row);
        return Promise.resolve(stored);
      },
    ),
    hiddenEventOf: vi.fn(() =>
      Promise.resolve({ title: 'Coffee with Priya', durationMin: 60, locations: [] }),
    ),
    retireHiddenEvent: vi.fn(() => Promise.resolve(true)),
    findLinkableEvent: vi.fn(() =>
      Promise.resolve({ id: BASE_ID, title: 'Intro', ownerTimeZone: 'Asia/Kolkata' }),
    ),
    findByTokenHash: vi.fn(() => Promise.resolve(stored)),
    findById: vi.fn(() => Promise.resolve(stored)),
    list: vi.fn(() => Promise.resolve([])),
    revoke: vi.fn(() => Promise.resolve(true)),
  } satisfies SingleUseLinkRepository;
  const availability = {
    eventTypeFor: vi.fn(() => Promise.resolve(EVENT)),
    linkSlots: vi.fn(() => Promise.resolve({ timeZone: 'UTC', duration: 60, days: [] })),
    // 04:00–05:00 and 05:00–06:00 are free; 06:00 is busy.
    freeSlotsIn: vi.fn(() =>
      Promise.resolve([
        { start: at('2026-10-20T04:00:00Z'), end: at('2026-10-20T05:00:00Z') },
        { start: at('2026-10-20T05:00:00Z'), end: at('2026-10-20T06:00:00Z') },
      ]),
    ),
  };
  const publicPages = {
    eventById: vi.fn(() => Promise.resolve({ host: {}, event: {} } as PublicEventPage)),
  };
  const service = createSingleUseLinkService({
    repository,
    availability,
    publicPages,
    cipher,
    clock: fixedClock(NOW),
    webUrl: 'https://cal.example.test',
    meetReady: () => Promise.resolve(meetReady),
  });
  return {
    service,
    repository,
    availability,
    publicPages,
    current: () => stored,
  };
}

describe('one-off meetings (Phase 11 M3)', () => {
  it('creates the hidden event and its link, expiring at the end of the last window', async () => {
    const { service, repository } = setup();

    const created = await service.createOneOff(OWNER, { ...INPUT, baseEventTypeId: BASE_ID });

    const [event, row] = repository.createOneOff.mock.calls[0] ?? [];
    expect(event).toEqual({
      title: 'Coffee with Priya',
      durationMin: 60,
      locations: [INPUT.location],
      settingsFromEventTypeId: BASE_ID,
    });
    expect(row?.expiresAt).toBe(at('2026-10-20T07:00:00Z'));
    expect(row?.windows).toEqual([window('2026-10-20T04:00:00Z', '2026-10-20T07:00:00Z')]);
    expect(created).toMatchObject({ kind: 'ONE_OFF', state: 'active' });
    expect(created.url).toMatch(/\/l\/[\w-]{43}$/);
  });

  it('answers the windows ∩ free time right now', async () => {
    const { service } = setup();

    const created = await service.createOneOff(OWNER, INPUT);

    expect(created.effectiveWindows).toEqual([
      {
        startUtc: toIsoUtc(at('2026-10-20T04:00:00Z')),
        endUtc: toIsoUtc(at('2026-10-20T06:00:00Z')),
      },
    ]);
  });

  it('merges touching windows and sorts them', async () => {
    const { service, repository } = setup();

    await service.createOneOff(OWNER, {
      ...INPUT,
      windows: [
        window('2026-10-21T04:00:00Z', '2026-10-21T05:00:00Z'),
        window('2026-10-20T05:00:00Z', '2026-10-20T07:00:00Z'),
        window('2026-10-20T04:00:00Z', '2026-10-20T05:00:00Z'),
      ],
    });

    expect(repository.createOneOff.mock.calls[0]?.[1].windows).toEqual([
      window('2026-10-20T04:00:00Z', '2026-10-20T07:00:00Z'),
      window('2026-10-21T04:00:00Z', '2026-10-21T05:00:00Z'),
    ]);
  });

  it.each([
    [
      'overlapping windows',
      [
        window('2026-10-20T04:00:00Z', '2026-10-20T06:00:00Z'),
        window('2026-10-20T05:00:00Z', '2026-10-20T07:00:00Z'),
      ],
    ],
    ['a window shorter than the meeting', [window('2026-10-20T04:00:00Z', '2026-10-20T04:30:00Z')]],
    ['a window already started', [window('2026-10-14T11:00:00Z', '2026-10-14T13:00:00Z')]],
    ['a window more than a year ahead', [window('2027-11-01T04:00:00Z', '2027-11-01T06:00:00Z')]],
  ])('refuses %s with 400', async (_label, windows) => {
    const { service, repository } = setup();

    const refused = service.createOneOff(OWNER, { ...INPUT, windows });

    await expect(refused).rejects.toBeInstanceOf(ValidationError);
    await expect(refused).rejects.toMatchObject({
      details: { body: { fieldErrors: { windows: [expect.any(String)] } } },
    });
    expect(repository.createOneOff).not.toHaveBeenCalled();
  });

  it('refuses a base event that is not one of the owner’s active events', async () => {
    const { service, repository } = setup();
    repository.findLinkableEvent.mockResolvedValueOnce(null as never);

    await expect(
      service.createOneOff(OWNER, { ...INPUT, baseEventTypeId: BASE_ID }),
    ).rejects.toMatchObject({
      details: { body: { fieldErrors: { baseEventTypeId: [expect.any(String)] } } },
    });
  });

  it('refuses a Google Meet location until Google Calendar is ready', async () => {
    const { service } = setup({ meetReady: false });

    await expect(
      service.createOneOff(OWNER, { ...INPUT, location: { kind: 'google_meet' } }),
    ).rejects.toMatchObject({ status: 400, code: 'GOOGLE_NOT_CONNECTED' });
  });

  it('serves link slots with the windows as working hours, and the hidden event page', async () => {
    const { service, availability, publicPages } = setup();
    const created = await service.createOneOff(OWNER, INPUT);
    const token = created.url.split('/l/')[1] ?? '';

    await service.slots(token, { from: '2026-10-20', to: '2026-10-20', tz: 'UTC' } as never);
    await service.page(token);

    expect(availability.linkSlots).toHaveBeenCalledWith(
      EVENT,
      expect.objectContaining({
        bounds: null,
        windows: [{ start: at('2026-10-20T04:00:00Z'), end: at('2026-10-20T07:00:00Z') }],
      }),
      expect.anything(),
    );
    expect(publicPages.eventById).toHaveBeenCalledWith('asha', HIDDEN_ID);
  });

  it('retires the hidden event when the link is revoked', async () => {
    const { service, repository } = setup();
    const created = await service.createOneOff(OWNER, INPUT);

    await service.revoke(OWNER, created.id);

    expect(repository.retireHiddenEvent).toHaveBeenCalledWith(OWNER, HIDDEN_ID, NOW);
  });

  it('duplicates a one-off with its future windows, copying the hidden event settings', async () => {
    const { service, repository } = setup();
    const created = await service.createOneOff(OWNER, INPUT);

    await service.duplicate(OWNER, created.id);

    const [event] = repository.createOneOff.mock.calls[1] ?? [];
    expect(event).toMatchObject({ title: 'Coffee with Priya', settingsFromEventTypeId: HIDDEN_ID });
  });
});
