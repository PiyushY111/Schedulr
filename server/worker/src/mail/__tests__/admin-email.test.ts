import { describe, expect, it, vi } from 'vitest';

import { createAdminEmailJobs } from '../admin-email';
import type { ResendSource } from '../admin-email';

const ORIGINAL = '0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90';
const BOOKING = '11111111-1111-4111-8111-111111111111';

const source = (overrides: Partial<ResendSource> = {}): ResendSource => ({
  id: ORIGINAL,
  toEmail: 'sam@example.test',
  toName: 'Sam Lee',
  fromName: 'Asha Rao via Scheduler',
  replyTo: 'asha@example.test',
  subject: 'Confirmed: Intro with Asha Rao',
  category: 'TRANSACTIONAL',
  htmlBody: '<p>Confirmed</p>',
  textBody: 'Confirmed',
  icsMethod: 'REQUEST',
  icsBody: 'BEGIN:VCALENDAR\r\nMETHOD:REQUEST\r\nEND:VCALENDAR',
  unsubscribeToken: null,
  bookingId: BOOKING,
  ...overrides,
});

function setup(found: ResendSource | null = source()) {
  const sendEmail = vi.fn(() =>
    Promise.resolve({ messageId: 'new-1', status: 'QUEUED' as const, deduped: false }),
  );
  const logger = { info: vi.fn(), warn: vi.fn() };
  const jobs = createAdminEmailJobs({
    load: vi.fn(() => Promise.resolve(found)),
    sendEmail: sendEmail,
    logger,
  });
  const input = () => (sendEmail.mock.calls[0] as unknown as [Record<string, unknown>])[0];
  return { jobs, sendEmail, input, logger };
}

describe('resend (Phase 10 M6)', () => {
  it('sends the stored email again as a new message linked to the original', async () => {
    const { jobs, input } = setup();

    expect(await jobs.resend({ messageId: ORIGINAL, n: 2 })).toEqual({
      status: 'sent',
      messageId: 'new-1',
    });
    expect(input()).toEqual({
      template: 'raw',
      category: 'TRANSACTIONAL',
      to: { email: 'sam@example.test', name: 'Sam Lee' },
      data: {
        subject: 'Confirmed: Intro with Asha Rao',
        html: '<p>Confirmed</p>',
        text: 'Confirmed',
      },
      fromName: 'Asha Rao via Scheduler',
      replyTo: 'asha@example.test',
      bookingId: BOOKING,
      calendar: { method: 'REQUEST', ics: 'BEGIN:VCALENDAR\r\nMETHOD:REQUEST\r\nEND:VCALENDAR' },
      dedupeKey: `resend:${ORIGINAL}:2`,
      resentFromId: ORIGINAL,
    });
  });

  it('keeps a reminder’s unsubscribe link', async () => {
    const { jobs, input } = setup(
      source({ category: 'REMINDER', unsubscribeToken: 'tok', icsMethod: null, icsBody: null }),
    );

    await jobs.resend({ messageId: ORIGINAL, n: 1 });

    expect(input()).toMatchObject({ category: 'REMINDER', unsubscribeToken: 'tok' });
    expect(input()).not.toHaveProperty('calendar');
  });

  it('cannot resend a message whose body was purged, or that is gone', async () => {
    const purged = setup(source({ htmlBody: null, textBody: null }));
    const gone = setup(null);

    expect(await purged.jobs.resend({ messageId: ORIGINAL, n: 1 })).toEqual({
      status: 'body-purged',
    });
    expect(await gone.jobs.resend({ messageId: ORIGINAL, n: 1 })).toEqual({ status: 'not-found' });
    expect(purged.sendEmail).not.toHaveBeenCalled();
    expect(gone.sendEmail).not.toHaveBeenCalled();
  });
});

describe('test send (Phase 10 M6)', () => {
  it('renders the template with sample data and sends it as TEST mail', async () => {
    const { jobs, input } = setup();

    await jobs.testSend({ template: 'booking.reminder', to: 'owner@example.test' });

    expect(input()).toMatchObject({
      template: 'raw',
      category: 'TEST',
      to: { email: 'owner@example.test' },
    });
    const data = input().data as { subject: string; html: string; text: string };
    expect(data.subject).toMatch(/^\[Test\] Reminder: /);
    expect(data.text.length).toBeGreaterThan(0);
  });

  it('refuses keys that are not templates (and raw mail)', async () => {
    const { jobs, sendEmail } = setup();

    expect(await jobs.testSend({ template: 'raw', to: 'owner@example.test' })).toEqual({
      status: 'unknown-template',
    });
    expect(await jobs.testSend({ template: 'nope', to: 'owner@example.test' })).toEqual({
      status: 'unknown-template',
    });
    expect(sendEmail).not.toHaveBeenCalled();
  });
});

describe('email processor routing (Phase 10 M6)', () => {
  it('hands resend and test-send jobs to the admin handlers', async () => {
    const { createEmailProcessor } = await import('../../processors/email');
    const adminEmail = {
      resend: vi.fn(() => Promise.resolve({ status: 'sent' })),
      testSend: vi.fn(() => Promise.resolve({ status: 'sent' })),
    };
    const processor = createEmailProcessor({ sendEmail: vi.fn() as never, adminEmail });
    const context = { logger: { info: vi.fn(), warn: vi.fn() } } as never;

    await processor(
      { name: 'resend-message', data: { messageId: ORIGINAL, n: 1 } } as never,
      context,
    );
    await processor(
      { name: 'test-send', data: { template: 'booking.reminder', to: 'a@b.test' } } as never,
      context,
    );

    expect(adminEmail.resend).toHaveBeenCalledWith({ messageId: ORIGINAL, n: 1 });
    expect(adminEmail.testSend).toHaveBeenCalledWith({
      template: 'booking.reminder',
      to: 'a@b.test',
    });
  });
});
