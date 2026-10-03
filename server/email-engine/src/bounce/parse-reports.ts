import { parseHeaderBlock, parseMime, walkParts } from './mime-parts';
import type { MimePart } from './mime-parts';

export type DsnAction = 'failed' | 'delayed' | 'delivered' | 'relayed' | 'expanded';

export interface DsnRecipient {
  recipient: string | null;
  originalRecipient: string | null;
  action: DsnAction | null;
  status: string | null;
  diagnostic: string | null;
  remoteMta: string | null;
}

/** Our headers found in the returned message, for matching when the VERP is missing. */
export interface OriginalRef {
  schedulerId: string | null;
  messageIdHdr: string | null;
}

export type InboundReport =
  | { kind: 'DSN'; reportingMta: string | null; recipients: DsnRecipient[]; original: OriginalRef }
  | {
      kind: 'ARF';
      feedbackType: string | null;
      userAgent: string | null;
      originalRcptTo: string | null;
      sourceIp: string | null;
      original: OriginalRef;
    }
  | { kind: 'AUTO_REPLY' }
  | { kind: 'UNKNOWN' };

const ACTIONS = new Set<DsnAction>(['failed', 'delayed', 'delivered', 'relayed', 'expanded']);
const STATUS = /\b([245])\.(\d{1,3})\.(\d{1,3})\b/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RETURNED_PARTS = new Set([
  'message/rfc822',
  'text/rfc822-headers',
  'message/global',
  'message/global-headers',
]);
const DSN_PARTS = new Set(['message/delivery-status', 'message/global-delivery-status']);
const PLAIN_BOUNCE_SUBJECT =
  /undeliver|delivery status|failure notice|returned mail|mail delivery failed/i;

/** `rfc822; sam@example.org` → `sam@example.org`. */
const addressOf = (value: string | undefined) => {
  if (value === undefined) return null;
  const address = value
    .slice(value.indexOf(';') + 1)
    .trim()
    .replace(/^<|>$/g, '');
  return address.length > 0 ? address : null;
};

/** RFC 3464 §2: per-message fields, then one block per recipient, separated by blank lines. */
export function parseDeliveryStatus(body: string): {
  reportingMta: string | null;
  recipients: DsnRecipient[];
} {
  const blocks = body
    .replace(/\r?\n[ \t]+/g, ' ')
    .split(/\r?\n\s*\r?\n/)
    .map((block) => parseHeaderBlock(block))
    .filter((block) => block.size > 0);
  const perMessage = blocks.find((block) => !block.has('final-recipient'));
  const recipients = blocks
    .filter((block) => block.has('final-recipient'))
    .map((block): DsnRecipient => {
      const action = block.get('action')?.toLowerCase() as DsnAction | undefined;
      return {
        recipient: addressOf(block.get('final-recipient')),
        originalRecipient: addressOf(block.get('original-recipient')),
        action: action !== undefined && ACTIONS.has(action) ? action : null,
        status: STATUS.exec(block.get('status') ?? '')?.[0] ?? null,
        diagnostic: block.get('diagnostic-code') ?? null,
        remoteMta: block.get('remote-mta') ?? null,
      };
    });
  return { reportingMta: addressOf(perMessage?.get('reporting-mta')), recipients };
}

/** RFC 5965 §3.1 fields of a `message/feedback-report` part. */
export function parseFeedbackReport(body: string) {
  const fields = parseHeaderBlock(body);
  const redactedOrAddress = (value: string | undefined) => {
    const address = addressOf(
      value?.includes(';') === true ? value : value === undefined ? undefined : `x;${value}`,
    );
    return address === null || address.toLowerCase() === 'redacted' || !address.includes('@')
      ? null
      : address;
  };
  return {
    feedbackType: fields.get('feedback-type')?.toLowerCase() ?? null,
    userAgent: fields.get('user-agent') ?? null,
    originalRcptTo: redactedOrAddress(fields.get('original-rcpt-to')),
    sourceIp: fields.get('source-ip') ?? null,
  };
}

function originalFrom(text: string): OriginalRef {
  const headers = parseHeaderBlock(text.split(/\r?\n\r?\n/)[0] ?? '');
  const schedulerId = headers.get('x-scheduler-message-id')?.trim() ?? null;
  return {
    schedulerId: schedulerId !== null && UUID.test(schedulerId) ? schedulerId.toLowerCase() : null,
    messageIdHdr: /<[^<>\s]+>/.exec(headers.get('message-id') ?? '')?.[0] ?? null,
  };
}

function originalOf(root: MimePart): OriginalRef {
  for (const part of walkParts(root)) {
    if (RETURNED_PARTS.has(part.contentType)) return originalFrom(part.body);
  }
  return { schedulerId: null, messageIdHdr: null };
}

/** Plain-text bounces (qmail and friends): headers of the original appear in the body. */
function originalInText(body: string): OriginalRef {
  const start = body.search(/^(?:From|To|Subject|Message-ID|X-Scheduler-Message-ID):/im);
  return start === -1 ? { schedulerId: null, messageIdHdr: null } : originalFrom(body.slice(start));
}

function isAutoReply(headers: Map<string, string>): boolean {
  const autoSubmitted = headers.get('auto-submitted')?.toLowerCase() ?? '';
  return (
    autoSubmitted.startsWith('auto-replied') ||
    headers.has('x-autoreply') ||
    headers.has('x-autorespond') ||
    /^auto_reply$/i.test(headers.get('precedence') ?? '') ||
    /out of (the )?office|automatic reply|auto(matic)?[- ]?reply/i.test(
      headers.get('subject') ?? '',
    )
  );
}

/**
 * Reads one message received by the bounce listener: a DSN (RFC 3464 / 6533), an ARF report
 * (RFC 5965), a plain-text bounce (heuristic: bounce-like subject and a 5.x.x code), an
 * auto-reply, or something else.
 */
export function readInbound(raw: string): InboundReport {
  const root = parseMime(raw);
  const reportType = root.params.get('report-type')?.toLowerCase();

  if (root.contentType === 'multipart/report' && reportType?.endsWith('delivery-status') === true) {
    const status = [...walkParts(root)].find((part) => DSN_PARTS.has(part.contentType));
    return { kind: 'DSN', ...parseDeliveryStatus(status?.body ?? ''), original: originalOf(root) };
  }
  if (root.contentType === 'multipart/report' && reportType === 'feedback-report') {
    const report = [...walkParts(root)].find(
      (part) => part.contentType === 'message/feedback-report',
    );
    return { kind: 'ARF', ...parseFeedbackReport(report?.body ?? ''), original: originalOf(root) };
  }

  const text = [...walkParts(root)].find((part) => part.contentType === 'text/plain')?.body ?? '';
  const code = STATUS.exec(text)?.[0];
  if (
    PLAIN_BOUNCE_SUBJECT.test(root.headers.get('subject') ?? '') &&
    code?.startsWith('5.') === true
  ) {
    const line = text.split(/\r?\n/).find((candidate) => candidate.includes(code)) ?? null;
    const recipient = /<([^<>\s]+@[^<>\s]+)>:/.exec(text)?.[1] ?? null;
    return {
      kind: 'DSN',
      reportingMta: null,
      recipients: [
        {
          recipient,
          originalRecipient: null,
          action: 'failed',
          status: code,
          diagnostic: line?.trim() ?? null,
          remoteMta: null,
        },
      ],
      original: originalInText(text),
    };
  }
  return isAutoReply(root.headers) ? { kind: 'AUTO_REPLY' } : { kind: 'UNKNOWN' };
}
