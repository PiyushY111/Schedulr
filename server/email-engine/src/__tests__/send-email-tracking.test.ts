import { describe, expect, it, vi } from 'vitest';

import { fixtures } from '@scheduler/email-templates';

import type { EmailQueue, NewMessage } from '../ports';
import { templateRenderer } from '../renderer';
import { createSendEmail } from '../send-email';
import type { EmailTracker } from '../tracking/tracker';

import { fakeStore, fixedClock } from './fake-store';

const NOW = Date.UTC(2026, 9, 13, 9);
const TRACKED = {
  html: '<html><body>tracked</body></html>',
  links: [{ index: 0, url: 'https://x.example/' }],
};

function setup(tracker?: EmailTracker, suppressed = false) {
  const store = fakeStore(
    suppressed ? [{ email: 'sam.lee@example.com', scope: 'ALL', reason: 'HARD_BOUNCE' }] : [],
  );
  store.insertMessage.mockImplementation((message) =>
    Promise.resolve({ id: message.id, status: message.status }),
  );
  const queue: EmailQueue = {
    enqueueDeliver: vi.fn(() => Promise.resolve()),
    hasPendingDelivery: vi.fn(() => Promise.resolve(false)),
  };
  const logger = { info: vi.fn(), error: vi.fn() };
  const sendEmail = createSendEmail({
    store,
    queue,
    renderer: templateRenderer,
    clock: fixedClock(NOW),
    logger,
    sender: { fromEmail: 'bookings@mail.test', fromName: 'Scheduler', domain: 'mail.test' },
    ...(tracker === undefined ? {} : { tracker }),
  });
  const stored = (): NewMessage => {
    const [call] = store.insertMessage.mock.calls;
    if (call === undefined) throw new Error('No message was stored');
    return call[0];
  };
  return { sendEmail, stored, logger };
}

const input = {
  template: 'booking.reminder' as const,
  to: { email: 'sam.lee@example.com', name: 'Sam Lee' },
  data: fixtures['booking.reminder'],
  category: 'REMINDER' as const,
  bookingId: 'b5c3a6d0-1111-4222-8333-944455556666',
};

const trackerReturning = (result: Awaited<ReturnType<EmailTracker['apply']>>) => {
  const apply = vi.fn<EmailTracker['apply']>(() => Promise.resolve(result));
  return { apply, tracker: { apply } satisfies EmailTracker };
};

describe('sendEmail with open/click tracking', () => {
  it('stores the HTML byte-identical when tracking is off for the message', async () => {
    // Arrange
    const plain = setup();
    const off = setup(trackerReturning(null).tracker);

    // Act
    await plain.sendEmail(input);
    await off.sendEmail(input);

    // Assert
    expect(off.stored().htmlBody).toBe(plain.stored().htmlBody);
    expect(off.stored()).toMatchObject({ trackingEnabled: false, links: [] });
  });

  it('stores the tracked HTML, its links and the flag when the tracker applies', async () => {
    const { apply, tracker } = trackerReturning(TRACKED);
    const { sendEmail, stored } = setup(tracker);

    await sendEmail(input);

    expect(apply).toHaveBeenCalledWith({
      messageId: stored().id,
      category: 'REMINDER',
      bookingId: input.bookingId,
      to: 'sam.lee@example.com',
      html: expect.stringContaining('<html') as string,
    });
    expect(stored()).toMatchObject({
      htmlBody: TRACKED.html,
      trackingEnabled: true,
      links: TRACKED.links,
    });
  });

  it('never tracks a suppressed message (it is not sent)', async () => {
    const { apply, tracker } = trackerReturning(TRACKED);
    const { sendEmail, stored } = setup(tracker, true);

    await sendEmail(input);

    expect(apply).not.toHaveBeenCalled();
    expect(stored()).toMatchObject({ status: 'SUPPRESSED', trackingEnabled: false });
  });

  it('sends untracked, and logs, when the tracking lookup fails', async () => {
    const failing: EmailTracker = { apply: vi.fn(() => Promise.reject(new Error('db down'))) };
    const { sendEmail, stored, logger } = setup(failing);

    const result = await sendEmail(input);

    expect(result.status).toBe('QUEUED');
    expect(stored()).toMatchObject({ trackingEnabled: false, links: [] });
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ messageId: stored().id }),
      expect.stringContaining('tracking'),
    );
  });
});
