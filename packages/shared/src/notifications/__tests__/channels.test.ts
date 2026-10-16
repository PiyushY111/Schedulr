import { describe, expect, it } from 'vitest';

import {
  DEFAULT_NOTIFICATION_CHANNELS,
  notificationChannelsSchema,
  parseStoredChannels,
  pushEnabledFor,
} from '../channels';

describe('notification channels', () => {
  it('defaults every booking kind to email and push', () => {
    expect(DEFAULT_NOTIFICATION_CHANNELS).toEqual({
      created: { email: true, push: true },
      rescheduled: { email: true, push: true },
      cancelled: { email: true, push: true },
    });
  });

  it('accepts a full channel map and rejects unknown kinds', () => {
    const ok = notificationChannelsSchema.safeParse({
      created: { email: true, push: false },
      rescheduled: { email: false, push: true },
      cancelled: { email: true, push: true },
    });
    const unknown = notificationChannelsSchema.safeParse({
      ...DEFAULT_NOTIFICATION_CHANNELS,
      approved: { email: true, push: true },
    });

    expect(ok.success).toBe(true);
    expect(unknown.success).toBe(false);
  });

  it('reads a stored row leniently: missing kinds and fields fall back to the defaults', () => {
    expect(parseStoredChannels({ cancelled: { push: false } })).toEqual({
      created: { email: true, push: true },
      rescheduled: { email: true, push: true },
      cancelled: { email: true, push: false },
    });
  });

  it('treats unreadable stored JSON as the defaults', () => {
    expect(parseStoredChannels('nonsense')).toEqual(DEFAULT_NOTIFICATION_CHANNELS);
    expect(parseStoredChannels(null)).toEqual(DEFAULT_NOTIFICATION_CHANNELS);
    expect(parseStoredChannels({ created: { push: 'yes' } })).toEqual(
      DEFAULT_NOTIFICATION_CHANNELS,
    );
  });

  it('answers whether push is on for a kind, defaulting to on without a row', () => {
    expect(pushEnabledFor(null, 'created')).toBe(true);
    expect(pushEnabledFor({ cancelled: { push: false } }, 'cancelled')).toBe(false);
    expect(pushEnabledFor({ cancelled: { push: false } }, 'rescheduled')).toBe(true);
  });
});
