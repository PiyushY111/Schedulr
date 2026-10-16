import { createConnection } from 'node:net';

import { describe, expect, it } from 'vitest';

import { startFakeSmtp } from '../fake-smtp';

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
});
