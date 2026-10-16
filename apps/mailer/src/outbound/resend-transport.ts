import { feedbackId, listUnsubscribeHeaders, singleLine } from '@scheduler/email-engine';
import type { MimeContext, MimeSource } from '@scheduler/email-engine';

import type { DeliveryResult, Transport } from './transport';

/** Resend's send endpoint (HTTPS: hosts that block SMTP ports still reach it). */
export const RESEND_SEND_URL = 'https://api.resend.com/emails';
const RESEND_HOST = 'api.resend.com';
const SENT = 250;
/**
 * Every refusal is "try again later". A bad key, an unverified domain or a rate limit are about
 * our account, never the recipient, so none may become a bounce that suppresses their address; the
 * retry schedule gives up after 72 h and the message log shows Resend's reason.
 */
const RETRY = 451;
const REQUEST_TIMEOUT_MS = 15_000;

interface ResendPayload {
  from: string;
  to: string[];
  reply_to?: string;
  subject: string;
  html: string;
  text: string;
  headers: Record<string, string>;
  attachments?: { filename: string; content: string }[];
}

/** `"Name" <address>` with quotes and backslashes escaped; the bare address without a name. */
const mailbox = (email: string, name: string | null): string =>
  name === null ? email : `"${singleLine(name).replace(/["\\]/g, '\\$&')}" <${email}>`;

/** The same message the MIME path builds (`buildMime`), as Resend's JSON fields. */
export function resendPayloadOf(source: MimeSource, context: MimeContext): ResendPayload {
  const unsubscribe =
    source.category === 'REMINDER' && source.unsubscribeToken !== null
      ? listUnsubscribeHeaders(context.apiUrl, source.unsubscribeToken)
      : {};
  return {
    from: mailbox(source.fromEmail, source.fromName ?? context.defaultFromName),
    to: [mailbox(source.toEmail, source.toName)],
    ...(source.replyTo === null ? {} : { reply_to: source.replyTo }),
    subject: singleLine(source.subject),
    html: source.htmlBody,
    text: source.textBody,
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
          attachments: [
            { filename: 'invite.ics', content: Buffer.from(source.icsBody).toString('base64') },
          ],
        }),
  };
}

const attempt = (code: number, response: string): DeliveryResult => ({
  kind: 'attempt',
  result: { type: 'reply', code, response },
  mxHost: RESEND_HOST,
  tls: { version: 'https', cipher: null, authorized: true },
});

async function idOf(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { id?: unknown };
    return typeof body.id === 'string' ? body.id : '';
  } catch {
    return '';
  }
}

/** Delivery through Resend's HTTPS API. */
export function createResendTransport(deps: {
  apiKey: string;
  fetch?: typeof globalThis.fetch;
}): Transport {
  const send = deps.fetch ?? globalThis.fetch;
  return {
    async deliver(request) {
      if (request.message === undefined)
        throw new Error('The Resend transport needs the stored message, not only MIME');
      const { source, context } = request.message;
      let res: Response;
      try {
        res = await send(RESEND_SEND_URL, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${deps.apiKey}`,
            'content-type': 'application/json',
            accept: 'application/json',
            // Resend drops a repeat with the same key: a retry after a timeout never sends twice.
            'idempotency-key': source.id,
          },
          body: JSON.stringify(resendPayloadOf(source, context)),
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        return {
          kind: 'attempt',
          result: { type: 'connection', response: `Resend: ${reason}` },
          mxHost: RESEND_HOST,
          tls: null,
        };
      }
      if (res.ok) return attempt(SENT, `${String(SENT)} Resend accepted ${await idOf(res)}`);
      const detail = (await res.text().catch(() => '')).slice(0, 200);
      return attempt(RETRY, `${String(RETRY)} Resend answered ${String(res.status)}: ${detail}`);
    },
  };
}
