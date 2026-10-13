import { describe, expect, it, vi } from 'vitest';

import type { NewMessage } from '../ports';
import { templateRenderer } from '../renderer';
import { createSendEmail } from '../send-email';

import { fakeStore, fixedClock } from './fake-store';

/** Phase 10 M6: message-log actions (resend, test send) go through the one send path. */
function setup() {
  const store = fakeStore();
  store.insertMessage.mockImplementation((message) =>
    Promise.resolve({ id: message.id, status: message.status }),
  );
  const queue = { enqueueDeliver: vi.fn(() => Promise.resolve()), hasPendingDelivery: vi.fn() };
  const sendEmail = createSendEmail({
    store,
    queue,
    renderer: templateRenderer,
    clock: fixedClock(Date.UTC(2026, 9, 13, 9)),
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as never,
    sender: { fromEmail: 'bookings@mail.test', fromName: 'Scheduler', domain: 'mail.test' },
  });
  const stored = () => (store.insertMessage.mock.calls[0] as [NewMessage, unknown])[0];
  return { sendEmail, store, queue, stored };
}

const raw = { subject: 'Confirmed: Intro', html: '<p>Hi</p>', text: 'Hi' };

describe('sendEmail for the message log', () => {
  it('links a resend to the message it repeats, with a new Message-ID', async () => {
    const { sendEmail, stored } = setup();

    await sendEmail({
      template: 'raw',
      category: 'TRANSACTIONAL',
      to: { email: 'sam@example.test' },
      data: raw,
      dedupeKey: 'resend:m1:1',
      resentFromId: '0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90',
    });

    expect(stored()).toMatchObject({
      resentFromId: '0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90',
      dedupeKey: 'resend:m1:1',
      subject: 'Confirmed: Intro',
      templateKey: 'raw',
    });
    expect(stored().messageIdHdr).toBe(`<${stored().id}@mail.test>`);
  });

  it('leaves ordinary mail unlinked', async () => {
    const { sendEmail, stored } = setup();

    await sendEmail({
      template: 'raw',
      category: 'TRANSACTIONAL',
      to: { email: 'a@b.test' },
      data: raw,
    });

    expect(stored().resentFromId).toBeNull();
    expect(stored().providerGroup).toBe('other');
  });

  it('groups the recipient by provider when the message is stored (Phase 10 M7)', async () => {
    const { sendEmail, stored } = setup();

    await sendEmail({
      template: 'raw',
      category: 'TRANSACTIONAL',
      to: { email: 'sam@gmail.com' },
      data: raw,
    });

    expect(stored().providerGroup).toBe('gmail');
  });

  it('sends a test as TEST mail, right behind account mail in the queue', async () => {
    const { sendEmail, stored, queue } = setup();

    await sendEmail({
      template: 'raw',
      category: 'TEST',
      to: { email: 'owner@b.test' },
      data: raw,
    });

    expect(stored().category).toBe('TEST');
    expect(queue.enqueueDeliver).toHaveBeenCalledWith(stored().id, { priority: 2, delayMs: 0 });
  });
});
