import { describe, expect, it, vi } from 'vitest';

import { verifyTrackingToken } from '../sign';
import { createEmailTracker, TRACKABLE_CATEGORIES } from '../tracker';
import type { TrackingPolicy } from '../tracker';

const NOW = Date.UTC(2026, 9, 13, 10);
const MESSAGE = '0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90';
const keys = { active: 'tracking-secret-for-tests-0123456789abcdef' };
const html = '<html><body><a href="https://meet.google.com/abc">Join</a></body></html>';

const tracker = (enabled: boolean) => {
  const isEnabled = vi.fn<TrackingPolicy['isEnabled']>(() => Promise.resolve(enabled));
  const policy: TrackingPolicy = { isEnabled };
  return {
    isEnabled,
    tracker: createEmailTracker({
      policy,
      keys,
      apiUrl: 'https://api.scheduler.example.com/',
      webUrl: 'https://scheduler.example.com',
      clock: { now: () => NOW },
    }),
  };
};

const input = {
  messageId: MESSAGE,
  category: 'REMINDER' as const,
  bookingId: 'b5c3a6d0-1111-4222-8333-944455556666',
  to: 'sam@example.org',
  html,
};

describe('email tracker', () => {
  it('returns null (untouched) when the owner has tracking off for the category', async () => {
    const { tracker: subject } = tracker(false);

    expect(await subject.apply(input)).toBe(null);
  });

  it('signs a click token per link and an open token for the pixel', async () => {
    const { tracker: subject, isEnabled } = tracker(true);

    const result = await subject.apply(input);

    expect(isEnabled).toHaveBeenCalledWith({
      category: 'REMINDER',
      bookingId: input.bookingId,
      to: input.to,
    });
    expect(result?.links).toEqual([{ index: 0, url: 'https://meet.google.com/abc' }]);
    const click = /\/api\/v1\/email\/t\/c\/([^"]+)"/.exec(result?.html ?? '')?.[1] ?? '';
    const open = /\/api\/v1\/email\/t\/o\/([^"]+)\.gif"/.exec(result?.html ?? '')?.[1] ?? '';
    expect(result?.html).toContain('https://api.scheduler.example.com/api/v1/email/t/c/');
    expect(verifyTrackingToken(click, keys, NOW)).toEqual({
      kind: 'click',
      messageId: MESSAGE,
      index: 0,
    });
    expect(verifyTrackingToken(open, keys, NOW)).toEqual({
      kind: 'open',
      messageId: MESSAGE,
      index: 0,
    });
  });

  it.each(['ACCOUNT', 'ALERT', 'TEST'] as const)(
    'never tracks %s mail, whatever the setting says',
    async (category) => {
      const { tracker: subject, isEnabled } = tracker(true);

      expect(await subject.apply({ ...input, category })).toBe(null);
      expect(isEnabled).not.toHaveBeenCalled();
    },
  );

  it('offers tracking for booking, reminder and digest mail only', () => {
    expect(TRACKABLE_CATEGORIES).toEqual(['TRANSACTIONAL', 'REMINDER', 'DIGEST']);
  });
});
