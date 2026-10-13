import { describe, expect, it, vi } from 'vitest';

import { fixtures } from '@scheduler/email-templates';

import type { Customization } from '../customization/customizer';
import type { EmailQueue } from '../ports';
import { templateRenderer } from '../renderer';
import { createSendEmail } from '../send-email';

import { fakeStore, fixedClock } from './fake-store';

const NOW = Date.UTC(2026, 9, 5, 9);

function setup(customization: Customization | null) {
  const store = fakeStore();
  store.insertMessage.mockImplementation((message) =>
    Promise.resolve({ id: message.id, status: message.status }),
  );
  const queue: EmailQueue = {
    enqueueDeliver: vi.fn(() => Promise.resolve()),
    hasPendingDelivery: vi.fn(() => Promise.resolve(false)),
  };
  const logger = { info: vi.fn(), error: vi.fn() };
  const customizer =
    customization === null ? undefined : { customize: vi.fn(() => Promise.resolve(customization)) };
  const sendEmail = createSendEmail({
    store,
    queue,
    renderer: templateRenderer,
    clock: fixedClock(NOW),
    logger,
    sender: { fromEmail: 'bookings@mail.test', fromName: 'Scheduler', domain: 'mail.test' },
    ...(customizer === undefined ? {} : { customizer }),
  });
  return { store, sendEmail, customizer, logger };
}

const input = {
  template: 'booking.confirmed.invitee' as const,
  to: { email: 'sam.lee@example.com', name: 'Sam Lee' },
  data: fixtures['booking.confirmed.invitee'],
  category: 'TRANSACTIONAL' as const,
  bookingId: 'b5c3a6d0-1111-4222-8333-944455556666',
};

describe('sendEmail with custom templates', () => {
  it('stores the owner’s wording and records which version was used', async () => {
    const { store, sendEmail, customizer } = setup({
      kind: 'custom',
      source: 'custom:tpl-1@2026-10-01T12:00:00.000Z',
      rendered: { subject: 'Custom subject', html: '<p>custom</p>', text: 'custom' },
    });

    await sendEmail(input);

    expect(customizer?.customize).toHaveBeenCalledWith({
      template: input.template,
      data: input.data,
      to: input.to.email,
      bookingId: input.bookingId,
    });
    expect(store.insertMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        subject: 'Custom subject',
        htmlBody: '<p>custom</p>',
        textBody: 'custom',
        // The registry key stays: stale-mail cancellation and the owner UI key on it.
        templateKey: 'booking.confirmed.invitee',
      }),
      { type: 'QUEUED', detail: { template: 'custom:tpl-1@2026-10-01T12:00:00.000Z' } },
    );
  });

  it('sends the built-in template and records the fallback when the custom one fails', async () => {
    const { store, sendEmail, logger } = setup({
      kind: 'fallback',
      templateId: 'tpl-1',
      error: 'The template does not validate',
    });

    const result = await sendEmail(input);

    expect(store.insertMessage).toHaveBeenCalledWith(
      expect.objectContaining({ subject: 'Confirmed: 30-minute intro with Asha Rao' }),
      { type: 'QUEUED' },
    );
    expect(store.appendEvent).toHaveBeenCalledWith(
      result.messageId,
      {
        type: 'TEMPLATE_FALLBACK',
        detail: { templateId: 'tpl-1', error: 'The template does not validate' },
      },
      NOW,
    );
    expect(logger.error).toHaveBeenCalled();
  });

  it('behaves exactly as before without a customizer', async () => {
    const { store, sendEmail } = setup(null);

    await sendEmail(input);

    expect(store.insertMessage).toHaveBeenCalledWith(
      expect.objectContaining({ subject: 'Confirmed: 30-minute intro with Asha Rao' }),
      { type: 'QUEUED' },
    );
    expect(store.appendEvent).not.toHaveBeenCalled();
  });
});
