import { feedbackId, listUnsubscribeHeaders, singleLine } from '@scheduler/email-engine';
import type { MimeContext, MimeSource } from '@scheduler/email-engine';

import type { DeliveryResult, Transport } from './transport';

/** Brevo's transactional send endpoint (HTTPS: hosts that block SMTP ports still reach it). */
export const BREVO_SEND_URL = 'https://api.brevo.com/v3/smtp/email';
const BREVO_HOST = 'api.brevo.com';
const SENT = 250;
/**
 * Every refusal is "try again later". A bad key, a blocked sender or a rate limit are about our
 * account, never the recipient, so none may become a bounce that suppresses their address; the
 * retry schedule gives up after 72 h and the message log shows Brevo's reason.
 */
const RETRY = 451;
const REQUEST_TIMEOUT_MS = 15_000;

interface BrevoPayload {
  sender: { name: string; email: string };
  to: { email: string; name?: string }[];
  replyTo?: { email: string };
  subject: string;
  htmlContent: string;
  textContent: string;
  headers: Record<string, string>;
  attachment?: { name: string; content: string }[];
}

/** The same message the MIME path builds (`buildMime`), as Brevo's JSON fields. */
export function brevoPayloadOf(source: MimeSource, context: MimeContext): BrevoPayload {
  const unsubscribe =
    source.category === 'REMINDER' && source.unsubscribeToken !== null
      ? listUnsubscribeHeaders(context.apiUrl, source.unsubscribeToken)
      : {};
  return {
    sender: {
      name: singleLine(source.fromName ?? context.defaultFromName),
      email: source.fromEmail,
    },
    to: [
      source.toName === null
        ? { email: source.toEmail }
        : { email: source.toEmail, name: singleLine(source.toName) },
    ],
    ...(source.replyTo === null ? {} : { replyTo: { email: source.replyTo } }),
    subject: singleLine(source.subject),
    htmlContent: source.htmlBody,
    textContent: source.textBody,
    headers: {
      'Message-Id': source.messageIdHdr,
      'Auto-Submitted': 'auto-generated',
      'Feedback-ID': feedbackId(source.templateKey, source.category),
      'X-Scheduler-Message-Id': source.id,
      ...unsubscribe,
    },
    // Gmail and Outlook turn an attached METHOD:REQUEST .ics into an invite card.
    ...(source.icsBody === null
      ? {}
      : {
          attachment: [
            { name: 'invite.ics', content: Buffer.from(source.icsBody).toString('base64') },
          ],
        }),
  };
}

const attempt = (code: number, response: string): DeliveryResult => ({
  kind: 'attempt',
  result: { type: 'reply', code, response },
  mxHost: BREVO_HOST,
  tls: { version: 'https', cipher: null, authorized: true },
});

async function messageIdOf(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { messageId?: unknown };
    return typeof body.messageId === 'string' ? body.messageId : '';
  } catch {
    return '';
  }
}

/** Delivery through Brevo's HTTPS API (Render free blocks outbound SMTP ports). */
export function createBrevoTransport(deps: {
  apiKey: string;
  fetch?: typeof globalThis.fetch;
}): Transport {
  const send = deps.fetch ?? globalThis.fetch;
  return {
    async deliver(request) {
      if (request.message === undefined)
        throw new Error('The Brevo transport needs the stored message, not only MIME');
      const { source, context } = request.message;
      let res: Response;
      try {
        res = await send(BREVO_SEND_URL, {
          method: 'POST',
          headers: {
            'api-key': deps.apiKey,
            'content-type': 'application/json',
            accept: 'application/json',
          },
          body: JSON.stringify(brevoPayloadOf(source, context)),
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        return {
          kind: 'attempt',
          result: { type: 'connection', response: `Brevo: ${reason}` },
          mxHost: BREVO_HOST,
          tls: null,
        };
      }
      if (res.ok) return attempt(SENT, `${String(SENT)} Brevo accepted ${await messageIdOf(res)}`);
      const detail = (await res.text().catch(() => '')).slice(0, 200);
      return attempt(RETRY, `${String(RETRY)} Brevo answered ${String(res.status)}: ${detail}`);
    },
  };
}
