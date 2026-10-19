import { describe, expect, it } from 'vitest';

import { routingTargetSchema } from '@scheduler/routing';
import { buildBookingSchema, parsePrefill } from '@scheduler/shared';
import type { PublicQuestion } from '@scheduler/shared';

import { bookingLink, externalLink } from '../destination';

const COMPANY = '7d1c2b3a-0000-4000-8000-0000000000c1';
const SIZE = '7d1c2b3a-0000-4000-8000-0000000000c2';
const QUESTIONS: PublicQuestion[] = [
  {
    id: COMPANY,
    label: 'Company',
    type: 'SHORT_TEXT',
    required: false,
    options: [],
    helpText: null,
  },
  {
    id: SIZE,
    label: 'Size',
    type: 'SINGLE_SELECT',
    required: false,
    options: ['Small', 'Large'],
    helpText: null,
  },
];

const link = (answers: Record<string, unknown>) =>
  new URL(
    bookingLink({
      webUrl: 'https://app.test',
      username: 'asha',
      eventSlug: 'sales-call',
      questions: QUESTIONS,
      prefill: { who: 'name', mail: 'email', org: COMPANY, size: SIZE },
      answers,
      token: 'opaque-token',
    }),
  );

describe('bookingLink (Phase 13 M4 prefill)', () => {
  it('fills name, email and questions (by position) and carries the token', () => {
    const url = link({ who: ' Sam Lee ', mail: 'Sam@Example.com', org: 'Acme', size: 'Large' });

    expect(url.origin + url.pathname).toBe('https://app.test/asha/sales-call');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      name: 'Sam Lee',
      email: 'sam@example.com',
      a1: 'Acme',
      a2: 'Large',
      rs: 'opaque-token',
    });
  });

  it('produces params the booking form accepts as they are', () => {
    const url = link({ who: 'Sam', mail: 'sam@example.com', org: 'Acme', size: 'Small' });
    const prefill = parsePrefill(url.searchParams, QUESTIONS);

    const parsed = buildBookingSchema({
      questions: QUESTIONS,
      allowGuests: false,
      maxGuests: 0,
    }).safeParse({
      name: prefill.name,
      email: prefill.email,
      answers: prefill.answers,
    });

    expect(parsed.success).toBe(true);
  });

  it('drops what the booking form would refuse: a bad email, an unknown option', () => {
    const url = link({ who: 'Sam', mail: 'not-an-email', org: 'x'.repeat(301), size: 'Huge' });

    expect(url.searchParams.get('email')).toBeNull();
    expect(url.searchParams.get('a1')).toBeNull();
    expect(url.searchParams.get('a2')).toBeNull();
    expect(url.searchParams.get('name')).toBe('Sam');
  });

  it('ignores a mapping to a question the event no longer has', () => {
    const url = new URL(
      bookingLink({
        webUrl: 'https://app.test',
        username: 'asha',
        eventSlug: 'intro',
        questions: [],
        prefill: { org: COMPANY },
        answers: { org: 'Acme' },
        token: 't',
      }),
    );

    expect([...url.searchParams.keys()]).toEqual(['rs']);
  });
});

describe('externalLink', () => {
  const target = (passUtm: boolean) =>
    routingTargetSchema.parse({
      type: 'external_url',
      url: 'https://example.com/pricing?plan=pro',
      passUtm,
    }) as Extract<ReturnType<typeof routingTargetSchema.parse>, { type: 'external_url' }>;

  it('keeps the stored URL and never adds answers', () => {
    expect(externalLink(target(false), { utm_source: 'news' })).toBe(
      'https://example.com/pricing?plan=pro',
    );
  });

  it('passes the visitor utm_* params when asked', () => {
    expect(externalLink(target(true), { utm_source: 'news', utm_medium: '' })).toBe(
      'https://example.com/pricing?plan=pro&utm_source=news',
    );
  });
});
