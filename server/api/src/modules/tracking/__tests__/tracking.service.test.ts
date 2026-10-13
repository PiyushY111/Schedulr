import { describe, expect, it, vi } from 'vitest';

import { signTrackingToken } from '@scheduler/email-engine/tracking';

import type { TrackingRepository } from '../tracking.repository';
import { OPEN_DEDUPE_MS, createTrackingService } from '../tracking.service';

const NOW = Date.UTC(2026, 10, 2, 9);
const SENT = NOW - 3_600_000;
const MESSAGE = '0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90';
const keys = { active: 'tracking-secret-for-tests-0123456789abcdef' };
const CHROME = 'Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/129.0 Safari/537.36';

const open = signTrackingToken({ kind: 'open', messageId: MESSAGE, index: 0 }, keys, NOW);
const click = (index: number) =>
  signTrackingToken({ kind: 'click', messageId: MESSAGE, index }, keys, NOW);

interface Options {
  tracked?: boolean | null;
  lastOpenAt?: number | null;
  link?: string | null;
  sentAt?: number | null;
}

function setup({
  tracked = true,
  lastOpenAt = null,
  link = 'https://meet.google.com/abc',
  sentAt = SENT,
}: Options = {}) {
  const repository: TrackingRepository = {
    findMessage: vi.fn(() =>
      Promise.resolve(tracked === null ? null : { trackingEnabled: tracked, sentAt }),
    ),
    findLink: vi.fn(() => Promise.resolve(link)),
    lastEventAt: vi.fn(() => Promise.resolve(lastOpenAt)),
    recordEvent: vi.fn(() => Promise.resolve()),
  };
  const service = createTrackingService({ repository, keys, clock: { now: () => NOW } });
  return { service, repository };
}

describe('TrackingService (Phase 10 M8)', () => {
  describe('open pixel', () => {
    it('records an open for a genuine token', async () => {
      // Arrange
      const { service, repository } = setup();

      // Act
      await service.open(open, CHROME);

      // Assert
      expect(repository.recordEvent).toHaveBeenCalledWith(
        MESSAGE,
        'OPENED',
        { approximate: false },
        NOW,
      );
    });

    it('flags a mail-proxy fetch as approximate, with the reason', async () => {
      const { service, repository } = setup();

      await service.open(open, 'Mozilla/5.0 (via ggpht.com GoogleImageProxy)');

      expect(repository.recordEvent).toHaveBeenCalledWith(
        MESSAGE,
        'OPENED',
        { approximate: true, reason: 'gmail_image_proxy' },
        NOW,
      );
    });

    it('counts repeat opens once a minute at most', async () => {
      const recent = setup({ lastOpenAt: NOW - OPEN_DEDUPE_MS + 1_000 });
      const later = setup({ lastOpenAt: NOW - OPEN_DEDUPE_MS - 1_000 });

      await recent.service.open(open, CHROME);
      await later.service.open(open, CHROME);

      expect(OPEN_DEDUPE_MS).toBe(60_000);
      expect(recent.repository.recordEvent).not.toHaveBeenCalled();
      expect(later.repository.recordEvent).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['a forged token', 'abc.def'],
      ['a click token', click(0)],
    ])('records nothing for %s', async (_case, token) => {
      const { service, repository } = setup();

      await service.open(token, CHROME);

      expect(repository.findMessage).not.toHaveBeenCalled();
      expect(repository.recordEvent).not.toHaveBeenCalled();
    });

    it('records nothing for a deleted or untracked message', async () => {
      for (const tracked of [null, false]) {
        const { service, repository } = setup({ tracked });

        await service.open(open, CHROME);

        expect(repository.recordEvent).not.toHaveBeenCalled();
      }
    });
  });

  describe('click', () => {
    it('returns the stored URL and records the click', async () => {
      const { service, repository } = setup();

      const url = await service.click(click(2), CHROME);

      expect(url).toBe('https://meet.google.com/abc');
      expect(repository.findLink).toHaveBeenCalledWith(MESSAGE, 2);
      expect(repository.recordEvent).toHaveBeenCalledWith(
        MESSAGE,
        'CLICKED',
        { index: 2, approximate: false },
        NOW,
      );
    });

    it('flags a click within 2 s of sending as a scanner prefetch', async () => {
      const { service, repository } = setup({ sentAt: NOW - 500 });

      await service.click(click(0), CHROME);

      expect(repository.recordEvent).toHaveBeenCalledWith(
        MESSAGE,
        'CLICKED',
        { index: 0, approximate: true, reason: 'prefetch_on_delivery' },
        NOW,
      );
    });

    it.each([
      ['a forged token', () => setup(), 'abc.def'],
      ['an open token', () => setup(), open],
      ['an unknown link', () => setup({ link: null }), click(9)],
    ])('returns null (404) for %s', async (_case, make, token) => {
      const { service, repository } = make();

      expect(await service.click(token, CHROME)).toBe(null);
      expect(repository.recordEvent).not.toHaveBeenCalled();
    });
  });
});
