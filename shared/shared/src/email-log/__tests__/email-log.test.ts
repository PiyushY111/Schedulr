import { describe, expect, it } from 'vitest';

import {
  emailMessagesQuerySchema,
  suppressionCreateSchema,
  suppressionsQuerySchema,
  testSendRequestSchema,
} from '../schemas';

describe('message log query (Phase 10 M6)', () => {
  it('reads comma-separated status and category filters', () => {
    const query = emailMessagesQuerySchema.parse({
      status: 'SENT,BOUNCED',
      category: 'TRANSACTIONAL',
    });

    expect(query).toMatchObject({
      status: ['SENT', 'BOUNCED'],
      category: ['TRANSACTIONAL'],
      limit: 50,
    });
  });

  it('rejects unknown statuses, a search under 3 characters, and dates out of order', () => {
    expect(emailMessagesQuerySchema.safeParse({ status: 'SENT,LOST' }).success).toBe(false);
    expect(emailMessagesQuerySchema.safeParse({ q: 'ab' }).success).toBe(false);
    expect(
      emailMessagesQuerySchema.safeParse({
        from: '2026-10-10T00:00:00.000Z',
        to: '2026-10-01T00:00:00.000Z',
      }).success,
    ).toBe(false);
  });

  it('lower-cases the domain filter', () => {
    expect(emailMessagesQuerySchema.parse({ domain: 'Gmail.COM' }).domain).toBe('gmail.com');
  });
});

describe('test send and suppressions', () => {
  it('takes a template and an optional address', () => {
    expect(testSendRequestSchema.parse({ template: 'booking.reminder' })).toEqual({
      template: 'booking.reminder',
    });
    expect(testSendRequestSchema.safeParse({ template: 'x', to: 'nope' }).success).toBe(false);
  });

  it('adds manual suppressions by address and filters the list by reason', () => {
    expect(suppressionCreateSchema.parse({ email: 'Sam@Example.test' })).toEqual({
      email: 'sam@example.test',
    });
    expect(suppressionsQuerySchema.parse({ reason: 'COMPLAINT' })).toMatchObject({
      reason: 'COMPLAINT',
      limit: 50,
    });
    expect(suppressionsQuerySchema.safeParse({ reason: 'SPAM' }).success).toBe(false);
  });
});
