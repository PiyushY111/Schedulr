import { describe, expect, it, vi } from 'vitest';

import { fromIsoUtc, toIsoUtc } from '@scheduler/scheduling';
import type { PublicEventPage } from '@scheduler/shared';
import { createTokenCipher } from '@scheduler/shared/crypto';

import { fixedClock } from '../../../lib/clock';
import { AppError, ValidationError } from '../../../lib/errors';
import { decryptToken, hashToken } from '../../../lib/tokens';
import type { SlotEventType } from '../../availability/repository';
import type { LinkWithContext, NewSingleUseLink, SingleUseLinkRepository } from '../repository';
import { createSingleUseLinkService } from '../service';

const NOW = fromIsoUtc('2026-10-14T12:00:00Z');
const DAY_MS = 86_400_000;
const OWNER = 'owner-1';
const EVENT_ID = '6f1c0d1e-4b8a-4c51-9f0e-3f3c2a1b0c9d';
const cipher = createTokenCipher({ activeKeyId: 1, keys: new Map([[1, Buffer.alloc(32, 7)]]) });

const stored = (overrides: Partial<LinkWithContext> = {}): LinkWithContext => ({
  id: 'link-1',
  ownerId: OWNER,
  eventTypeId: EVENT_ID,
  kind: 'SINGLE_USE',
  label: 'For Priya',
  encryptedToken: 'v1.x.y.z',
  dateFrom: null,
  dateTo: null,
  windows: null,
  expiresAt: null,
  usedAt: null,
  bookingId: null,
  revokedAt: null,
  createdAt: NOW - DAY_MS,
  eventTitle: 'Intro call',
  eventSlug: 'intro',
  eventLive: true,
  ownerUsername: 'asha',
  ownerTimeZone: 'Asia/Kolkata',
  bookingUid: null,
  ...overrides,
});

const EVENT: SlotEventType = {
  id: EVENT_ID,
  ownerId: OWNER,
  durations: [30],
  defaultDuration: 30,
  weekStart: 'MONDAY',
  secret: false,
  kind: 'ONE_ON_ONE',
  hosts: [OWNER],
  settings: {} as SlotEventType['settings'],
};

const PAGE = { host: { username: 'asha' }, event: { slug: 'intro' } } as unknown as PublicEventPage;

function setup(link: LinkWithContext | null = stored()) {
  const repository = {
    create: vi.fn((row: NewSingleUseLink) =>
      Promise.resolve(
        stored({
          ...row,
          windows: null,
          createdAt: NOW,
          expiresAt: row.expiresAt,
        }),
      ),
    ),
    findLinkableEvent: vi.fn(() =>
      Promise.resolve({ id: EVENT_ID, title: 'Intro call', ownerTimeZone: 'Asia/Kolkata' }),
    ),
    findByTokenHash: vi.fn(() => Promise.resolve(link)),
    findById: vi.fn(() => Promise.resolve(link)),
    list: vi.fn(() => Promise.resolve([] as LinkWithContext[])),
    revoke: vi.fn(() => Promise.resolve(true)),
    createOneOff: vi.fn(),
    hiddenEventOf: vi.fn(),
    retireHiddenEvent: vi.fn(),
  } satisfies SingleUseLinkRepository;
  const availability = {
    eventTypeFor: vi.fn(() => Promise.resolve(EVENT)),
    linkSlots: vi.fn(() => Promise.resolve({ timeZone: 'UTC', duration: 30, days: [] })),
    freeSlotsIn: vi.fn(() => Promise.resolve([])),
  };
  const publicPages = { eventById: vi.fn(() => Promise.resolve(PAGE)) };
  const service = createSingleUseLinkService({
    repository,
    availability,
    publicPages,
    cipher,
    clock: fixedClock(NOW),
    webUrl: 'https://cal.example.test/',
  });
  return { service, repository, availability, publicPages };
}

describe('single-use links: owner (Phase 11 M2)', () => {
  it('creates a link: only the token hash and its ciphertext are stored, the URL carries the token', async () => {
    const { service, repository } = setup();

    const created = await service.create(OWNER, { eventTypeId: EVENT_ID, label: 'For Priya' });

    const row = repository.create.mock.calls[0]?.[0];
    const token = created.url.split('/l/')[1] ?? '';
    expect(created.url).toMatch(/^https:\/\/cal\.example\.test\/l\/[\w-]{43}$/);
    expect(row?.tokenHash).toBe(hashToken(token));
    expect(row?.tokenHash).not.toBe(token);
    expect(
      decryptToken(cipher, row?.encryptedToken ?? '', {
        kind: 'single-use-link',
        id: row?.id ?? '',
      }),
    ).toBe(token);
    expect(created.state).toBe('active');
  });

  it('defaults the expiry to the end of the last allowed day, owner-local', async () => {
    const { service, repository } = setup();

    await service.create(OWNER, {
      eventTypeId: EVENT_ID,
      dateFrom: '2026-10-20',
      dateTo: '2026-10-22',
    });

    // Kolkata is UTC+5:30: 23 Oct 00:00 there is 22 Oct 18:30 UTC.
    expect(repository.create.mock.calls[0]?.[0].expiresAt).toBe(fromIsoUtc('2026-10-22T18:30:00Z'));
  });

  it.each([
    ['an inactive or unknown event', { eventTypeId: EVENT_ID }, 'eventTypeId', true],
    ['a last day already past', { eventTypeId: EVENT_ID, dateTo: '2026-10-13' }, 'dateTo', false],
    [
      'dates more than a year ahead',
      { eventTypeId: EVENT_ID, dateFrom: '2027-11-01' },
      'dateFrom',
      false,
    ],
    [
      'an expiry in the past',
      { eventTypeId: EVENT_ID, expiresAt: '2026-10-14T11:00:00Z' },
      'expiresAt',
      false,
    ],
    [
      'an expiry more than a year ahead',
      { eventTypeId: EVENT_ID, expiresAt: '2027-12-01T00:00:00Z' },
      'expiresAt',
      false,
    ],
  ])('refuses %s', async (_label, input, field, unknownEvent) => {
    const { service, repository } = setup();
    if (unknownEvent) repository.findLinkableEvent.mockResolvedValueOnce(null as never);

    const refused = service.create(OWNER, input);

    await expect(refused).rejects.toBeInstanceOf(ValidationError);
    await expect(refused).rejects.toMatchObject({
      details: { body: { fieldErrors: { [field]: [expect.any(String)] } } },
    });
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('pages newest first and hands back a cursor when more rows follow', async () => {
    const { service, repository } = setup();
    const rows = Array.from({ length: 51 }, (_, i) =>
      stored({ id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, createdAt: NOW - i }),
    );
    repository.list.mockResolvedValueOnce(rows);

    const page = await service.list(OWNER, { state: 'active' });
    const next = await service.list(OWNER, { cursor: page.nextCursor ?? '' });

    expect(page.items).toHaveLength(50);
    expect(page.nextCursor).not.toBeNull();
    expect(repository.list).toHaveBeenLastCalledWith(
      OWNER,
      expect.objectContaining({ after: { createdAt: NOW - 49, id: rows[49]?.id }, limit: 50 }),
    );
    expect(next.nextCursor).toBeNull();
    await expect(service.list(OWNER, { cursor: 'nonsense' })).rejects.toBeInstanceOf(
      ValidationError,
    );
  });

  it('copies the URL of an active link again, and refuses one that is no longer usable', async () => {
    const token = 'A'.repeat(43);
    const encryptedToken = cipher.encrypt(token, 'single-use-link:link-1:token');
    const active = setup(stored({ encryptedToken }));
    const used = setup(stored({ encryptedToken, usedAt: NOW - 1, bookingId: 'b-1' }));

    await expect(active.service.url(OWNER, 'link-1')).resolves.toEqual({
      url: `https://cal.example.test/l/${token}`,
    });
    await expect(used.service.url(OWNER, 'link-1')).rejects.toMatchObject({
      status: 410,
      code: 'LINK_USED',
    });
  });

  it('revokes idempotently, and never a used link', async () => {
    const active = setup();
    const revoked = setup(stored({ revokedAt: NOW - 1 }));
    const used = setup(stored({ usedAt: NOW - 1, bookingId: 'b-1' }));
    active.repository.findById
      .mockResolvedValueOnce(stored())
      .mockResolvedValueOnce(stored({ revokedAt: NOW }));

    await expect(active.service.revoke(OWNER, 'link-1')).resolves.toMatchObject({
      state: 'revoked',
    });
    await expect(revoked.service.revoke(OWNER, 'link-1')).resolves.toMatchObject({
      state: 'revoked',
    });
    expect(revoked.repository.revoke).not.toHaveBeenCalled();
    await expect(used.service.revoke(OWNER, 'link-1')).rejects.toMatchObject({
      status: 409,
      code: 'CONFLICT',
    });
  });

  it('duplicates a used link with its label and event, dropping dates already past', async () => {
    const { service, repository } = setup(
      stored({ usedAt: NOW - 1, bookingId: 'b-1', dateFrom: '2026-10-01', dateTo: '2026-10-10' }),
    );

    const copy = await service.duplicate(OWNER, 'link-1');

    expect(repository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        eventTypeId: EVENT_ID,
        label: 'For Priya',
        dateFrom: null,
        dateTo: null,
      }),
    );
    expect(copy.state).toBe('active');
  });

  it('is 404 for another owner or an unknown link', async () => {
    const { service } = setup(null);

    await expect(service.revoke(OWNER, 'nope')).rejects.toMatchObject({ status: 404 });
  });
});

describe('single-use links: public (Phase 11 M2)', () => {
  it('always looks the token up by its hash, malformed or not; unknown is 404', async () => {
    const { service, repository } = setup(null);

    await expect(service.page('short')).rejects.toMatchObject({ status: 404 });
    expect(repository.findByTokenHash).toHaveBeenCalledWith(hashToken('short'));
  });

  it.each([
    [{ usedAt: NOW - 1, bookingId: 'b-1' }, 'LINK_USED'],
    [{ revokedAt: NOW - 1 }, 'LINK_REVOKED'],
    [{ expiresAt: NOW }, 'LINK_EXPIRED'],
  ])('answers 410 for a link that is %o', async (overrides, code) => {
    const { service } = setup(stored(overrides));

    const refused = service.page('t'.repeat(43));

    await expect(refused).rejects.toBeInstanceOf(AppError);
    await expect(refused).rejects.toMatchObject({ status: 410, code });
  });

  it('is 404 once the event itself is gone', async () => {
    const { service } = setup(stored({ eventLive: false }));

    await expect(service.page('t'.repeat(43))).rejects.toMatchObject({ status: 404 });
  });

  it('shows the event page with the link constraints', async () => {
    const { service, publicPages } = setup(
      stored({ dateFrom: '2026-10-20', dateTo: '2026-10-22', expiresAt: NOW + DAY_MS }),
    );

    const page = await service.page('t'.repeat(43));

    expect(publicPages.eventById).toHaveBeenCalledWith('asha', EVENT_ID);
    expect(page.link).toEqual({
      label: 'For Priya',
      dateFrom: '2026-10-20',
      dateTo: '2026-10-22',
      expiresAt: toIsoUtc(NOW + DAY_MS),
    });
  });

  it('serves slots through the link scope (owner-local dates, focus blocks allowed)', async () => {
    const { service, availability } = setup(
      stored({ dateFrom: '2026-10-20', dateTo: '2026-10-22' }),
    );
    const query = { from: '2026-10-20', to: '2026-10-26', tz: 'UTC' } as never;

    await service.slots('t'.repeat(43), query);

    expect(availability.linkSlots).toHaveBeenCalledWith(
      EVENT,
      {
        id: 'link-1',
        bounds: {
          start: fromIsoUtc('2026-10-19T18:30:00Z'),
          end: fromIsoUtc('2026-10-22T18:30:00Z'),
        },
        windows: null,
        allowFocusBlocks: true,
      },
      query,
    );
  });

  it('resolves a link for booking without judging its state (a replay must still work)', async () => {
    const { service } = setup(stored({ usedAt: NOW - 1, bookingId: 'b-1' }));

    const resolved = await service.resolveForBooking('t'.repeat(43));

    expect(resolved.state).toBe('used');
    expect(resolved).toMatchObject({ username: 'asha', slug: 'intro', eventType: EVENT });
  });
});
