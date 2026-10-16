import { describe, expect, it, vi } from 'vitest';

import type { MimeContext, MimeSource } from '@scheduler/email-engine';

import { createResendTransport, RESEND_SEND_URL } from '../resend-transport';
import type { DeliveryRequest } from '../transport';

const ICS = 'BEGIN:VCALENDAR\r\nMETHOD:REQUEST\r\nBEGIN:VEVENT\r\nEND:VEVENT\r\nEND:VCALENDAR';

const source = (overrides: Partial<MimeSource> = {}): MimeSource => ({
  id: 'msg-1',
  messageIdHdr: '<abc@mail.example.com>',
  toEmail: 'sam@example.org',
  toName: 'Sam "the" Lee',
  fromEmail: 'schedulr@example.com',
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
  date: Date.UTC(2026, 9, 17),
  defaultFromName: 'Schedulr',
  apiUrl: 'https://schedulr.example.com/',
};

const request = (overrides: Partial<MimeSource> = {}): DeliveryRequest => ({
  envelopeFrom: 'bounce+x@bounce.example.com',
  recipient: 'sam@example.org',
  raw: Buffer.from('unused by the API transport'),
  message: { source: source(overrides), context },
});

function setup(response: () => Promise<Response>) {
  const fetch = vi.fn<typeof globalThis.fetch>(response);
  return { fetch, transport: createResendTransport({ apiKey: 're_test', fetch }) };
}

const sentBody = (fetch: ReturnType<typeof setup>['fetch']) => {
  const body = fetch.mock.calls[0]?.[1]?.body;
  if (typeof body !== 'string') throw new Error('expected a JSON string body');
  return JSON.parse(body) as Record<string, unknown>;
};

const sentHeaders = (fetch: ReturnType<typeof setup>['fetch']) =>
  fetch.mock.calls[0]?.[1]?.headers as Record<string, string>;

const accepted = () =>
  Promise.resolve(new Response(JSON.stringify({ id: 'resend-1' }), { status: 200 }));

describe('Resend HTTPS transport', () => {
  it('posts the stored message with the API key, and reports it sent', async () => {
    const { fetch, transport } = setup(accepted);

    const result = await transport.deliver(request());

    expect(fetch).toHaveBeenCalledWith(
      RESEND_SEND_URL,
      expect.objectContaining({ method: 'POST' }),
    );
    expect(sentHeaders(fetch)).toMatchObject({
      authorization: 'Bearer re_test',
      'content-type': 'application/json',
      // A retry of the same message is never sent twice.
      'idempotency-key': 'msg-1',
    });
    expect(sentBody(fetch)).toMatchObject({
      from: '"Schedulr" <schedulr@example.com>',
      // Display names are quoted and escaped.
      to: ['"Sam \\"the\\" Lee" <sam@example.org>'],
      reply_to: 'host@example.com',
      // Header injection is folded away, as in the MIME path.
      subject: 'Confirmed: Intro Bcc: x@evil.test',
      html: '<p>See you</p>',
      text: 'See you',
      headers: {
        'Message-Id': '<abc@mail.example.com>',
        'Auto-Submitted': 'auto-generated',
        'Feedback-ID': 'booking.confirmed.invitee:TRANSACTIONAL:scheduler',
        'X-Scheduler-Message-Id': 'msg-1',
      },
    });
    expect(result).toEqual({
      kind: 'attempt',
      result: { type: 'reply', code: 250, response: '250 Resend accepted resend-1' },
      mxHost: 'api.resend.com',
      tls: { version: 'https', cipher: null, authorized: true },
    });
  });

  it('sends a bare address when there is no display name', async () => {
    const { fetch, transport } = setup(accepted);

    await transport.deliver(request({ toName: null, replyTo: null }));

    expect(sentBody(fetch).to).toEqual(['sam@example.org']);
    expect(sentBody(fetch)).not.toHaveProperty('reply_to');
  });

  it('attaches the calendar invite as invite.ics', async () => {
    const { fetch, transport } = setup(accepted);

    await transport.deliver(request({ icsMethod: 'REQUEST', icsBody: ICS }));

    expect(sentBody(fetch).attachments).toEqual([
      { filename: 'invite.ics', content: Buffer.from(ICS).toString('base64') },
    ]);
  });

  it('adds one-click unsubscribe headers to reminders only', async () => {
    const { fetch, transport } = setup(accepted);

    await transport.deliver(request({ category: 'REMINDER', unsubscribeToken: 'tok' }));

    expect(sentBody(fetch).headers).toMatchObject({
      'List-Unsubscribe': '<https://schedulr.example.com/api/v1/email/unsubscribe/tok>',
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    });
  });

  it.each([400, 401, 403, 422, 429, 500, 503])(
    'retries later on HTTP %i (never a bounce: a bad key or unverified domain must not suppress recipients)',
    async (status) => {
      const { transport } = setup(() =>
        Promise.resolve(new Response('{"message":"nope"}', { status })),
      );

      const result = await transport.deliver(request());

      expect(result).toMatchObject({
        kind: 'attempt',
        result: { type: 'reply', code: 451 },
        mxHost: 'api.resend.com',
      });
      if (result.kind === 'attempt') expect(result.result.response).toContain(String(status));
    },
  );

  it('treats a network failure as a connection error', async () => {
    const { transport } = setup(() => Promise.reject(new TypeError('fetch failed')));

    const result = await transport.deliver(request());

    expect(result).toEqual({
      kind: 'attempt',
      result: { type: 'connection', response: 'Resend: fetch failed' },
      mxHost: 'api.resend.com',
      tls: null,
    });
  });

  it('refuses a request without the stored message (a wiring bug, not a delivery failure)', async () => {
    const { transport } = setup(accepted);
    const { message: _message, ...bare } = request();

    await expect(transport.deliver(bare)).rejects.toThrow('needs the stored message');
  });
});
