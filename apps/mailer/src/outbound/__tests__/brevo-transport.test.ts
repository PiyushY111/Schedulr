import { describe, expect, it, vi } from 'vitest';

import type { MimeContext, MimeSource } from '@scheduler/email-engine';

import { BREVO_SEND_URL, createBrevoTransport } from '../brevo-transport';
import type { DeliveryRequest } from '../transport';

const ICS = 'BEGIN:VCALENDAR\r\nMETHOD:REQUEST\r\nBEGIN:VEVENT\r\nEND:VEVENT\r\nEND:VCALENDAR';

const source = (overrides: Partial<MimeSource> = {}): MimeSource => ({
  id: 'msg-1',
  messageIdHdr: '<abc@mail.example.com>',
  toEmail: 'sam@example.org',
  toName: 'Sam Lee',
  fromEmail: 'bookings@example.com',
  fromName: null,
  replyTo: 'host@example.com',
  subject: 'Confirmed: Intro\r\nBcc: x@evil.test',
  category: 'TRANSACTIONAL',
  templateKey: 'booking.confirmed.invitee',
  htmlBody: '<p>See you</p>',
  textBody: 'See you',
  icsMethod: null,
  icsBody: null,
  unsubscribeToken: null,
  ...overrides,
});

const context: MimeContext = {
  date: Date.UTC(2026, 9, 16),
  defaultFromName: 'Schedulr',
  apiUrl: 'https://scheduler.example.com/',
};

const request = (overrides: Partial<MimeSource> = {}): DeliveryRequest => ({
  envelopeFrom: 'bounce+x@bounce.example.com',
  recipient: 'sam@example.org',
  raw: Buffer.from('unused by the API transport'),
  message: { source: source(overrides), context },
});

function setup(response: () => Promise<Response>) {
  const fetch = vi.fn<typeof globalThis.fetch>(response);
  return { fetch, transport: createBrevoTransport({ apiKey: 'xkeysib-test', fetch }) };
}

const sentBody = (fetch: ReturnType<typeof setup>['fetch']) => {
  const body = fetch.mock.calls[0]?.[1]?.body;
  if (typeof body !== 'string') throw new Error('expected a JSON string body');
  return JSON.parse(body) as Record<string, unknown>;
};

const created = () =>
  Promise.resolve(new Response(JSON.stringify({ messageId: '<brevo-1@smtp>' }), { status: 201 }));

describe('Brevo HTTPS transport', () => {
  it('posts the stored message with the API key, and reports it sent', async () => {
    const { fetch, transport } = setup(created);

    const result = await transport.deliver(request());

    expect(fetch).toHaveBeenCalledWith(
      BREVO_SEND_URL,
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ 'api-key': 'xkeysib-test' }) as unknown,
      }),
    );
    expect(sentBody(fetch)).toMatchObject({
      sender: { name: 'Schedulr', email: 'bookings@example.com' },
      to: [{ email: 'sam@example.org', name: 'Sam Lee' }],
      replyTo: { email: 'host@example.com' },
      // Header injection is folded away, as in the MIME path.
      subject: 'Confirmed: Intro Bcc: x@evil.test',
      htmlContent: '<p>See you</p>',
      textContent: 'See you',
      headers: {
        'Message-Id': '<abc@mail.example.com>',
        'Auto-Submitted': 'auto-generated',
        'Feedback-ID': 'booking.confirmed.invitee:TRANSACTIONAL:scheduler',
        'X-Scheduler-Message-Id': 'msg-1',
      },
    });
    expect(result).toEqual({
      kind: 'attempt',
      result: { type: 'reply', code: 250, response: '250 Brevo accepted <brevo-1@smtp>' },
      mxHost: 'api.brevo.com',
      // The hop to Brevo is HTTPS with a verified certificate (fetch refuses anything else).
      tls: { version: 'https', cipher: null, authorized: true },
    });
  });

  it('attaches the calendar invite as invite.ics', async () => {
    const { fetch, transport } = setup(created);

    await transport.deliver(request({ icsMethod: 'REQUEST', icsBody: ICS }));

    expect(sentBody(fetch).attachment).toEqual([
      { name: 'invite.ics', content: Buffer.from(ICS).toString('base64') },
    ]);
  });

  it('adds one-click unsubscribe headers to reminders only', async () => {
    const { fetch, transport } = setup(created);

    await transport.deliver(request({ category: 'REMINDER', unsubscribeToken: 'tok' }));

    expect(sentBody(fetch).headers).toMatchObject({
      'List-Unsubscribe': '<https://scheduler.example.com/api/v1/email/unsubscribe/tok>',
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    });
  });

  it.each([400, 401, 403, 429, 500, 503])(
    'retries later on HTTP %i (never a bounce: a bad key must not suppress recipients)',
    async (status) => {
      const { transport } = setup(() =>
        Promise.resolve(new Response('{"message":"nope"}', { status })),
      );

      const result = await transport.deliver(request());

      expect(result).toMatchObject({
        kind: 'attempt',
        result: { type: 'reply', code: 451 },
        mxHost: 'api.brevo.com',
      });
      if (result.kind === 'attempt') expect(result.result.response).toContain(String(status));
    },
  );

  it('treats a network failure as a connection error', async () => {
    const { transport } = setup(() => Promise.reject(new TypeError('fetch failed')));

    const result = await transport.deliver(request());

    expect(result).toEqual({
      kind: 'attempt',
      result: { type: 'connection', response: 'Brevo: fetch failed' },
      mxHost: 'api.brevo.com',
      tls: null,
    });
  });

  it('refuses a request without the stored message (a wiring bug, not a delivery failure)', async () => {
    const { transport } = setup(created);
    const { message: _message, ...bare } = request();

    await expect(transport.deliver(bare)).rejects.toThrow('needs the stored message');
  });
});
