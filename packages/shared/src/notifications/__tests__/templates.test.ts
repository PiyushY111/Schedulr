import { describe, expect, it } from 'vitest';

import {
  isTemplateSlot,
  TEMPLATE_SLOTS,
  templatePreviewSchema,
  templateScopeQuerySchema,
  templateUpsertSchema,
} from '../templates';

describe('template slots', () => {
  it('lists every customizable trigger and audience; follow-up and reschedule requests are invitee-only', () => {
    expect(TEMPLATE_SLOTS).toEqual([
      { trigger: 'BOOKING_CONFIRMED', audience: 'INVITEE' },
      { trigger: 'BOOKING_CONFIRMED', audience: 'OWNER' },
      { trigger: 'BOOKING_RESCHEDULED', audience: 'INVITEE' },
      { trigger: 'BOOKING_RESCHEDULED', audience: 'OWNER' },
      { trigger: 'BOOKING_CANCELLED', audience: 'INVITEE' },
      { trigger: 'BOOKING_CANCELLED', audience: 'OWNER' },
      { trigger: 'REMINDER', audience: 'INVITEE' },
      { trigger: 'REMINDER', audience: 'OWNER' },
      { trigger: 'FOLLOW_UP', audience: 'INVITEE' },
      { trigger: 'RESCHEDULE_REQUESTED', audience: 'INVITEE' },
    ]);
    expect(isTemplateSlot('FOLLOW_UP', 'OWNER')).toBe(false);
    expect(isTemplateSlot('REMINDER', 'OWNER')).toBe(true);
  });
});

describe('templateUpsertSchema', () => {
  it('accepts a subject and a body', () => {
    expect(templateUpsertSchema.safeParse({ subject: 'Hi', body: 'Hello' }).success).toBe(true);
  });

  it('caps the subject at 200 and the body at 20 000 characters', () => {
    expect(templateUpsertSchema.safeParse({ subject: 'x'.repeat(201), body: 'b' }).success).toBe(
      false,
    );
    expect(templateUpsertSchema.safeParse({ subject: 's', body: 'x'.repeat(20_001) }).success).toBe(
      false,
    );
  });

  it('rejects unknown keys', () => {
    expect(templateUpsertSchema.safeParse({ subject: 's', body: 'b', html: '<b>' }).success).toBe(
      false,
    );
  });
});

describe('templateScopeQuerySchema', () => {
  it('takes an optional event type id', () => {
    expect(templateScopeQuerySchema.parse({})).toEqual({});
    expect(
      templateScopeQuerySchema.safeParse({ eventTypeId: '7b0c2a52-8f0f-4a9e-9d1e-8f0f4a9e9d1e' })
        .success,
    ).toBe(true);
    expect(templateScopeQuerySchema.safeParse({ eventTypeId: 'nope' }).success).toBe(false);
  });
});

describe('templatePreviewSchema', () => {
  it('needs a valid slot and accepts an optional booking uid', () => {
    const base = { trigger: 'REMINDER', audience: 'INVITEE', subject: 's', body: 'b' };

    expect(templatePreviewSchema.safeParse(base).success).toBe(true);
    expect(templatePreviewSchema.safeParse({ ...base, bookingUid: 'abc' }).success).toBe(true);
    expect(templatePreviewSchema.safeParse({ ...base, trigger: 'NOPE' }).success).toBe(false);
    expect(
      templatePreviewSchema.safeParse({ ...base, trigger: 'FOLLOW_UP', audience: 'OWNER' }).success,
    ).toBe(false);
  });
});
