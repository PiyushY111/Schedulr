import { describe, expect, it, vi } from 'vitest';

import { TemplateDataError } from '../../errors';
import { MailerError } from '../../port';
import type { SendEmail } from '../../send-email';
import { CATEGORY_FROM_PORT, createEngineMailer } from '../engine-mailer';

const email = {
  to: 'sam@example.org',
  subject: 'Hello',
  html: '<p>Hi</p>',
  text: 'Hi',
  category: 'auth' as const,
  dedupeKey: 'send-auth-1',
};

describe('engine mailer (MailerPort over sendEmail)', () => {
  it('stores pre-rendered mail as the raw template with the mapped category', async () => {
    const sendEmail = vi
      .fn<SendEmail>()
      .mockResolvedValue({ messageId: 'm-1', status: 'QUEUED', deduped: false });

    expect(await createEngineMailer(sendEmail).send(email)).toEqual({ messageId: 'm-1' });
    expect(sendEmail).toHaveBeenCalledWith({
      template: 'raw',
      to: { email: 'sam@example.org' },
      data: { subject: 'Hello', html: '<p>Hi</p>', text: 'Hi' },
      category: 'ACCOUNT',
      dedupeKey: 'send-auth-1',
      calendar: undefined,
    });
  });

  it('maps every port category', () => {
    expect(CATEGORY_FROM_PORT).toEqual({
      auth: 'ACCOUNT',
      booking: 'TRANSACTIONAL',
      system: 'TRANSACTIONAL',
      reminder: 'REMINDER',
    });
  });

  it('turns an .ics attachment with a method into the invite part', async () => {
    const sendEmail = vi
      .fn<SendEmail>()
      .mockResolvedValue({ messageId: 'm-2', status: 'QUEUED', deduped: false });

    await createEngineMailer(sendEmail).send({
      ...email,
      category: 'booking',
      attachments: [
        {
          filename: 'meeting.ics',
          contentType: 'text/calendar',
          content: 'METHOD:CANCEL',
          method: 'CANCEL',
        },
      ],
    });

    expect(sendEmail.mock.calls[0]?.[0]).toMatchObject({
      category: 'TRANSACTIONAL',
      calendar: { method: 'CANCEL', ics: 'METHOD:CANCEL' },
    });
  });

  it('reports invalid input as permanent and anything else as transient', async () => {
    const invalid = createEngineMailer(
      vi.fn<SendEmail>().mockRejectedValue(new TemplateDataError('raw', 'subject')),
    );
    const down = createEngineMailer(vi.fn<SendEmail>().mockRejectedValue(new Error('db down')));

    await expect(invalid.send(email)).rejects.toMatchObject({
      name: 'MailerError',
      permanent: true,
    });
    await expect(down.send(email)).rejects.toBeInstanceOf(MailerError);
    await expect(down.send(email)).rejects.toMatchObject({ permanent: false });
  });
});
