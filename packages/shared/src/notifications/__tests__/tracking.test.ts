import { describe, expect, it } from 'vitest';

import {
  DEFAULT_EMAIL_TRACKING,
  emailTrackingSchema,
  parseStoredTracking,
  storedTrackingOf,
  TRACKABLE_EMAIL_CATEGORIES,
  trackingEnabledFor,
} from '../tracking';

describe('email tracking settings', () => {
  it('cover booking, reminder and digest mail, all off by default (D6)', () => {
    expect(TRACKABLE_EMAIL_CATEGORIES).toEqual(['TRANSACTIONAL', 'REMINDER', 'DIGEST']);
    expect(DEFAULT_EMAIL_TRACKING).toEqual({
      TRANSACTIONAL: false,
      REMINDER: false,
      DIGEST: false,
    });
  });

  it('read the stored `{ CATEGORY: { tracking } }` column, defaulting what is missing to off', () => {
    expect(parseStoredTracking({ REMINDER: { tracking: true } })).toEqual({
      TRANSACTIONAL: false,
      REMINDER: true,
      DIGEST: false,
    });
    expect(parseStoredTracking({})).toEqual(DEFAULT_EMAIL_TRACKING);
  });

  it('read junk as all off, never as on', () => {
    for (const junk of [
      null,
      'yes',
      42,
      [],
      { REMINDER: true },
      { REMINDER: { tracking: 'yes' } },
    ]) {
      expect(parseStoredTracking(junk)).toEqual(DEFAULT_EMAIL_TRACKING);
    }
  });

  it('ignore stored values for categories that can never be tracked', () => {
    const stored = { ACCOUNT: { tracking: true }, ALERT: { tracking: true } };

    expect(parseStoredTracking(stored)).toEqual(DEFAULT_EMAIL_TRACKING);
    expect(trackingEnabledFor(stored, 'TRANSACTIONAL')).toBe(false);
  });

  it('write back in the stored shape', () => {
    const settings = { TRANSACTIONAL: true, REMINDER: false, DIGEST: true };

    expect(storedTrackingOf(settings)).toEqual({
      TRANSACTIONAL: { tracking: true },
      REMINDER: { tracking: false },
      DIGEST: { tracking: true },
    });
    expect(parseStoredTracking(storedTrackingOf(settings))).toEqual(settings);
  });

  it('validate the PUT body strictly', () => {
    expect(emailTrackingSchema.safeParse(DEFAULT_EMAIL_TRACKING).success).toBe(true);
    expect(
      emailTrackingSchema.safeParse({ ...DEFAULT_EMAIL_TRACKING, ACCOUNT: true }).success,
    ).toBe(false);
    expect(emailTrackingSchema.safeParse({ REMINDER: true }).success).toBe(false);
  });
});
