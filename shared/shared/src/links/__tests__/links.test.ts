import { describe, expect, it } from 'vitest';

import {
  LINK_STATES,
  linkCreateSchema,
  linksQuerySchema,
  linkStateOf,
  oneOffCreateSchema,
  SINGLE_USE_TOKEN_FIELD,
} from '../index';

const EVENT = '6f1c0d1e-4b8a-4c51-9f0e-3f3c2a1b0c9d';
const NOW = Date.parse('2026-10-14T12:00:00Z');

describe('linkCreateSchema', () => {
  it('needs only the event; the label is trimmed', () => {
    expect(linkCreateSchema.parse({ eventTypeId: EVENT, label: '  For Priya ' })).toEqual({
      eventTypeId: EVENT,
      label: 'For Priya',
    });
  });

  it('refuses a range that ends before it starts', () => {
    const result = linkCreateSchema.safeParse({
      eventTypeId: EVENT,
      dateFrom: '2026-10-20',
      dateTo: '2026-10-19',
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['dateTo']);
  });

  it('refuses unreal dates, an empty label and a malformed expiry', () => {
    expect(linkCreateSchema.safeParse({ eventTypeId: EVENT, dateFrom: '2026-02-30' }).success).toBe(
      false,
    );
    expect(linkCreateSchema.safeParse({ eventTypeId: EVENT, label: '   ' }).success).toBe(false);
    expect(linkCreateSchema.safeParse({ eventTypeId: EVENT, expiresAt: 'tomorrow' }).success).toBe(
      false,
    );
  });

  it('refuses unknown fields', () => {
    expect(linkCreateSchema.safeParse({ eventTypeId: EVENT, uses: 3 }).success).toBe(false);
  });
});

describe('linksQuerySchema', () => {
  it('defaults to every state and accepts a state filter and an event', () => {
    expect(linksQuerySchema.parse({})).toEqual({});
    expect(linksQuerySchema.parse({ state: 'used', eventTypeId: EVENT })).toEqual({
      state: 'used',
      eventTypeId: EVENT,
    });
    expect(linksQuerySchema.safeParse({ state: 'gone' }).success).toBe(false);
  });
});

describe('linkStateOf', () => {
  const link = {
    revokedAt: null as number | null,
    usedAt: null as number | null,
    expiresAt: null as number | null,
  };

  it('orders states revoked > used > expired > active', () => {
    expect(linkStateOf(link, NOW)).toBe('active');
    expect(linkStateOf({ ...link, expiresAt: NOW + 1 }, NOW)).toBe('active');
    expect(linkStateOf({ ...link, expiresAt: NOW }, NOW)).toBe('expired');
    expect(linkStateOf({ ...link, expiresAt: NOW, usedAt: NOW - 5 }, NOW)).toBe('used');
    expect(linkStateOf({ ...link, expiresAt: NOW, usedAt: NOW - 5, revokedAt: NOW }, NOW)).toBe(
      'revoked',
    );
  });

  it('knows every state and the body field the token travels in', () => {
    expect(LINK_STATES).toEqual(['active', 'used', 'expired', 'revoked']);
    expect(SINGLE_USE_TOKEN_FIELD).toBe('singleUseToken');
  });
});

describe('oneOffCreateSchema (Phase 11 M3)', () => {
  const valid = {
    title: '  Coffee with Priya ',
    durationMin: 45,
    location: { kind: 'in_person', address: 'Blue Tokai, Indiranagar' },
    windows: [{ startUtc: '2026-10-20T04:30:00Z', endUtc: '2026-10-20T07:30:00Z' }],
  };

  it('accepts a title, duration, place and windows; the title is trimmed', () => {
    const parsed = oneOffCreateSchema.parse(valid);

    expect(parsed.title).toBe('Coffee with Priya');
    expect(parsed.windows).toHaveLength(1);
  });

  it('allows no location (details shared later)', () => {
    expect(oneOffCreateSchema.safeParse({ ...valid, location: null }).success).toBe(true);
  });

  it.each([
    ['no windows', { windows: [] }],
    ['more than 20 windows', { windows: Array.from({ length: 21 }, () => valid.windows[0]) }],
    [
      'a window that ends before it starts',
      {
        windows: [{ startUtc: '2026-10-20T07:30:00Z', endUtc: '2026-10-20T04:30:00Z' }],
      },
    ],
    ['a duration below 5 minutes', { durationMin: 4 }],
    ['an empty title', { title: '  ' }],
  ])('refuses %s', (_label, change) => {
    expect(oneOffCreateSchema.safeParse({ ...valid, ...change }).success).toBe(false);
  });
});
