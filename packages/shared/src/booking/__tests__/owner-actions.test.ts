import { describe, expect, it } from 'vitest';

import {
  editLocationSchema,
  feedbackSubmitSchema,
  noShowSchema,
  requestRescheduleSchema,
  resendConfirmationSchema,
} from '../owner-actions';

describe('owner action bodies (Phase 10 M3)', () => {
  it('request reschedule: an optional note of at most 1000 characters', () => {
    expect(requestRescheduleSchema.parse({})).toEqual({});
    expect(requestRescheduleSchema.parse({ message: '  Sorry!  ' })).toEqual({ message: 'Sorry!' });
    expect(requestRescheduleSchema.safeParse({ message: 'x'.repeat(1001) }).success).toBe(false);
  });

  it('no-show: a boolean', () => {
    expect(noShowSchema.safeParse({ noShow: true }).success).toBe(true);
    expect(noShowSchema.safeParse({ noShow: 'yes' }).success).toBe(false);
  });

  it('edit location: a valid location and whether to email; notify defaults to true', () => {
    expect(
      editLocationSchema.parse({ location: { kind: 'in_person', address: '1 Main St' } }),
    ).toEqual({ location: { kind: 'in_person', address: '1 Main St' }, notify: true });
    expect(editLocationSchema.safeParse({ location: { kind: 'teleport' } }).success).toBe(false);
  });

  it('resend: to the invitee or the owner', () => {
    expect(resendConfirmationSchema.safeParse({ audience: 'invitee' }).success).toBe(true);
    expect(resendConfirmationSchema.safeParse({ audience: 'guest' }).success).toBe(false);
  });
});

describe('feedbackSubmitSchema', () => {
  it('takes a 1–5 rating and an optional comment', () => {
    expect(feedbackSubmitSchema.parse({ rating: 4, comment: '  Useful  ' })).toEqual({
      rating: 4,
      comment: 'Useful',
    });
    expect(feedbackSubmitSchema.parse({ rating: 5, comment: '' })).toEqual({ rating: 5 });
    expect(feedbackSubmitSchema.safeParse({ rating: 0 }).success).toBe(false);
    expect(feedbackSubmitSchema.safeParse({ rating: 6 }).success).toBe(false);
    expect(feedbackSubmitSchema.safeParse({ rating: 3.5 }).success).toBe(false);
    expect(feedbackSubmitSchema.safeParse({ rating: 3, comment: 'x'.repeat(2001) }).success).toBe(
      false,
    );
  });
});
