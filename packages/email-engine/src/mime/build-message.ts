import MailComposer from 'nodemailer/lib/mail-composer';

import type { EpochMs } from '@scheduler/scheduling/time';
import { toDbInstant } from '@scheduler/scheduling/time';

import type { EmailCategory } from '../types';

import { feedbackId, listUnsubscribeHeaders, singleLine } from './headers';

/** The stored fields a message is built from (an EmailMessage row). */
export interface MimeSource {
  id: string;
  messageIdHdr: string;
  toEmail: string;
  toName: string | null;
  fromEmail: string;
  fromName: string | null;
  replyTo: string | null;
  subject: string;
  category: EmailCategory;
  templateKey: string;
  htmlBody: string;
  textBody: string;
  icsMethod: string | null;
  icsBody: string | null;
  unsubscribeToken: string | null;
}

export interface MimeContext {
  /** This attempt's time (`Date` header). */
  date: EpochMs;
  /** From display name when the message has none. */
  defaultFromName: string;
  /** Base of the one-click unsubscribe endpoint (API_PUBLIC_URL). */
  apiUrl: string;
}

/**
 * Bare LF in a body is invalid on the wire (RFC 5322 §2.3), and MTAs that repair it change the
 * bytes a DKIM body hash covers. The composer keeps them as given, so normalize first.
 */
const crlf = (text: string) => text.replace(/\r?\n|\r/g, '\r\n');

export class MimeBuildError extends Error {
  override readonly name = 'MimeBuildError';
}

/**
 * The unsigned RFC 5322 message (CRLF, quoted-printable text parts). The same stored
 * `Message-ID` is used on every attempt so receivers can drop duplicates. No Bcc and no
 * Return-Path: the envelope MAIL FROM (VERP) becomes Return-Path at the receiver.
 */
export async function buildMime(source: MimeSource, context: MimeContext): Promise<Buffer> {
  if ((source.icsMethod === null) !== (source.icsBody === null)) {
    throw new MimeBuildError('icsMethod and icsBody go together');
  }
  if (source.icsBody !== null && !source.icsBody.includes(`METHOD:${source.icsMethod ?? ''}`)) {
    throw new MimeBuildError('The calendar part method must match the .ics METHOD');
  }
  const reminderHeaders =
    source.category === 'REMINDER' && source.unsubscribeToken !== null
      ? listUnsubscribeHeaders(context.apiUrl, source.unsubscribeToken)
      : {};

  const composer = new MailComposer({
    from: {
      name: singleLine(source.fromName ?? context.defaultFromName),
      address: source.fromEmail,
    },
    to:
      source.toName === null
        ? source.toEmail
        : { name: singleLine(source.toName), address: source.toEmail },
    ...(source.replyTo === null ? {} : { replyTo: source.replyTo }),
    subject: singleLine(source.subject),
    messageId: source.messageIdHdr,
    date: toDbInstant(context.date),
    text: crlf(source.textBody),
    html: crlf(source.htmlBody),
    textEncoding: 'quoted-printable',
    ...(source.icsBody === null
      ? {}
      : {
          icalEvent: {
            method: source.icsMethod ?? 'REQUEST',
            filename: 'invite.ics',
            content: crlf(source.icsBody),
          },
        }),
    headers: {
      'Auto-Submitted': 'auto-generated',
      'Feedback-ID': feedbackId(source.templateKey, source.category),
      'X-Scheduler-Message-Id': source.id,
      ...reminderHeaders,
    },
  });
  return composer.compile().build();
}
