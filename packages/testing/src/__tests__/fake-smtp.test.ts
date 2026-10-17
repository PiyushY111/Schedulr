import { createConnection } from 'node:net';

import { createTransport } from 'nodemailer';
import { describe, expect, it } from 'vitest';

import { startFakeSmtp } from '../fake-smtp';

const CREDENTIALS = { user: 'relay', pass: 'secret' };

/** Sends one message through the fake over STARTTLS with nodemailer (smtp-server's test cert). */
const sendVia = (port: number, auth?: { user: string; pass: string }) =>
  createTransport({
    host: '127.0.0.1',
    port,
    requireTLS: true,
    tls: { rejectUnauthorized: false },
    auth,
  }).sendMail({ from: 'a@b.test', to: 'sam@example.test', subject: 'hi', text: 'body' });

/** A minimal SMTP dialogue over a raw socket; returns every server line. */
async function converse(port: number, commands: string[]): Promise<string[]> {
  const socket = createConnection(port, '127.0.0.1');
  const lines: string[] = [];
  let buffer = '';
  socket.on('data', (chunk) => {
    buffer += chunk.toString();
    const parts = buffer.split('\r\n');
    buffer = parts.pop() ?? '';
    lines.push(...parts);
  });
  const waitFor = async (count: number) => {
    for (let i = 0; i < 200 && lines.length < count; i += 1)
      await new Promise((r) => setTimeout(r, 10));
  };
  await waitFor(1);
  for (const command of commands) {
    const before = lines.length;
    socket.write(`${command}\r\n`);
    if (command !== 'DATA' && !command.endsWith('\r\n.')) await waitFor(before + 1);
    else await waitFor(before + 1);
  }
  socket.end();
  return lines;
}

describe('fake SMTP', () => {
  it('accepts a message and records envelope and body', async () => {
    const smtp = await startFakeSmtp();
    try {
      const lines = await converse(smtp.port, [
        'HELO test',
        'MAIL FROM:<b+x@bounce.test>',
        'RCPT TO:<sam@example.test>',
        'DATA',
        'Subject: hi\r\n\r\nbody\r\n.',
        'QUIT',
      ]);

      expect(lines.some((line) => line.startsWith('250 2.0.0 OK queued'))).toBe(true);
      expect(smtp.received).toMatchObject([
        { mailFrom: 'b+x@bounce.test', recipients: ['sam@example.test'] },
      ]);
      expect(smtp.received[0]?.raw.toString()).toContain('body');
      expect(smtp.connections()).toBe(1);
    } finally {
      await smtp.close();
    }
  });

  it('answers the script reply after DATA', async () => {
    const smtp = await startFakeSmtp({
      script: () => ({ code: 550, message: '5.1.1 User unknown' }),
    });
    try {
      const lines = await converse(smtp.port, [
        'HELO t',
        'MAIL FROM:<a@b.test>',
        'RCPT TO:<x@y.test>',
        'DATA',
        'x\r\n.',
      ]);

      expect(lines.at(-1)).toMatch(/^550 5\.1\.1 User unknown/);
      expect(smtp.received).toEqual([]);
    } finally {
      await smtp.close();
    }
  });

  it('rejects at RCPT with the rcpt reply, before any DATA', async () => {
    const smtp = await startFakeSmtp({
      rcpt: () => ({ code: 450, message: '4.2.1 Try again later' }),
    });
    try {
      const lines = await converse(smtp.port, [
        'HELO t',
        'MAIL FROM:<a@b.test>',
        'RCPT TO:<x@y.test>',
      ]);

      expect(lines.at(-1)).toMatch(/^450 4\.2\.1 Try again later/);
      expect(smtp.received).toEqual([]);
    } finally {
      await smtp.close();
    }
  });

  it('cuts the connection after DATA when the script says drop', async () => {
    const smtp = await startFakeSmtp({ script: () => 'drop' });
    try {
      const lines = await converse(smtp.port, [
        'HELO t',
        'MAIL FROM:<a@b.test>',
        'RCPT TO:<x@y.test>',
        'DATA',
        'x\r\n.',
      ]);

      expect(lines.some((line) => line.startsWith('250 2.0.0'))).toBe(false);
      expect(smtp.received).toEqual([]);
    } finally {
      await smtp.close();
    }
  });

  it('accepts mail after STARTTLS and AUTH with the right credentials', async () => {
    const smtp = await startFakeSmtp({ tls: true, auth: CREDENTIALS });
    try {
      await sendVia(smtp.port, CREDENTIALS);

      expect(smtp.received).toMatchObject([{ recipients: ['sam@example.test'], secure: true }]);
    } finally {
      await smtp.close();
    }
  });

  it('refuses AUTH with the wrong password (535)', async () => {
    const smtp = await startFakeSmtp({ tls: true, auth: CREDENTIALS });
    try {
      await expect(sendVia(smtp.port, { ...CREDENTIALS, pass: 'wrong' })).rejects.toMatchObject({
        responseCode: 535,
      });
      expect(smtp.received).toEqual([]);
    } finally {
      await smtp.close();
    }
  });
});
