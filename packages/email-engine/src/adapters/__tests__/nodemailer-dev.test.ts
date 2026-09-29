import type { AddressInfo } from 'node:net';

import { SMTPServer } from 'smtp-server';
import { afterEach, describe, expect, it } from 'vitest';

import { MailerError } from '../../port';
import type { OutboundEmail } from '../../port';
import { createDevMailer } from '../nodemailer-dev';

interface Received {
  from: string | undefined;
  to: string[];
  raw: string;
}

/** In-process SMTP server standing in for Mailpit; `rejectRcpt` simulates a 550. */
async function startSmtp({ rejectRcpt = false } = {}) {
  const received: Received[] = [];
  const server = new SMTPServer({
    authOptional: true,
    disabledCommands: ['STARTTLS'],
    logger: false,
    onRcptTo(address, _session, callback) {
      if (rejectRcpt) {
        const error = Object.assign(new Error('Mailbox unavailable'), { responseCode: 550 });
        callback(error);
        return;
      }
      callback();
    },
    onData(stream, session, callback) {
      let raw = '';
      stream.on('data', (chunk: Buffer) => (raw += chunk.toString()));
      stream.on('end', () => {
        const mailFrom = session.envelope.mailFrom;
        received.push({
          from: mailFrom === false ? undefined : mailFrom.address,
          to: session.envelope.rcptTo.map((rcpt) => rcpt.address),
          raw,
        });
        callback();
      });
    },
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.server.address() as AddressInfo;
  return { server, port, received };
}

const closeSmtp = (server: SMTPServer) =>
  new Promise<void>((resolve) => {
    server.close(() => {
      resolve();
    });
  });

const email: OutboundEmail = {
  to: 'jane@example.com',
  subject: 'Verify your email',
  html: '<p>Hello <strong>Jane</strong></p>',
  text: 'Hello Jane',
  category: 'auth',
  headers: { 'X-Test': 'yes' },
};

let stop: (() => Promise<void>) | undefined;

afterEach(async () => {
  await stop?.();
  stop = undefined;
});

describe('createDevMailer', () => {
  it('delivers over SMTP with the configured from, to, subject and both parts', async () => {
    // Arrange
    const smtp = await startSmtp();
    stop = () => closeSmtp(smtp.server);
    const mailer = createDevMailer({
      host: '127.0.0.1',
      port: smtp.port,
      from: 'Scheduler <no-reply@localhost>',
    });

    // Act
    const { messageId } = await mailer.send(email);

    // Assert
    expect(messageId).toMatch(/^<.+@.+>$/);
    expect(smtp.received).toHaveLength(1);
    const [message] = smtp.received;
    expect(message?.from).toBe('no-reply@localhost');
    expect(message?.to).toEqual(['jane@example.com']);
    expect(message?.raw).toContain('Subject: Verify your email');
    expect(message?.raw).toContain('From: Scheduler <no-reply@localhost>');
    expect(message?.raw).toContain('X-Test: yes');
    expect(message?.raw).toContain('X-Email-Category: auth');
    expect(message?.raw).toContain('text/plain');
    expect(message?.raw).toContain('text/html');
  });

  it('marks a 5xx rejection as permanent', async () => {
    const smtp = await startSmtp({ rejectRcpt: true });
    stop = () => closeSmtp(smtp.server);
    const mailer = createDevMailer({ host: '127.0.0.1', port: smtp.port, from: 'S <s@localhost>' });

    const error = await mailer.send(email).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(MailerError);
    expect((error as MailerError).permanent).toBe(true);
  });

  it('marks a connection failure as transient (retry)', async () => {
    const mailer = createDevMailer({ host: '127.0.0.1', port: 1, from: 'S <s@localhost>' });

    const error = await mailer.send(email).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(MailerError);
    expect((error as MailerError).permanent).toBe(false);
  });

  it('sends calendar attachments with their iTIP method', async () => {
    const smtp = await startSmtp();
    stop = () => closeSmtp(smtp.server);
    const mailer = createDevMailer({ host: '127.0.0.1', port: smtp.port, from: 'S <s@localhost>' });

    await mailer.send({
      ...email,
      attachments: [
        {
          filename: 'invite.ics',
          contentType: 'text/calendar',
          content: 'BEGIN:VCALENDAR',
          method: 'REQUEST',
        },
        { filename: 'notes.txt', contentType: 'text/plain', content: 'hi' },
      ],
    });

    expect(smtp.received[0]?.raw).toMatch(/text\/calendar; ?method=REQUEST/i);
    expect(smtp.received[0]?.raw).toContain('notes.txt');
  });
});
