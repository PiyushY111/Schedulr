import type { Clock, DeliverableMessage, EmailStore } from '../ports';
import type { EventDetail } from '../types';

import { bounceKindOf } from './bounce-kind';
import type { DsnRecipient, InboundReport } from './parse-reports';
import { recordBounce, recordComplaint } from './record-problem';

export type InboundOutcome =
  | { action: 'bounced' | 'complained' | 'delayed' | 'already-applied'; messageId: string }
  | {
      action: 'ignored';
      reason: 'auto-reply' | 'unknown' | 'not-a-failure' | 'feedback-type' | 'not-arf';
    }
  | { action: 'unmatched' };

export interface InboundTarget {
  /** From the VERP RCPT (authoritative), or null for the feedback-loop address. */
  verpMessageId: string | null;
  /** Mail to `fbl@` is processed only if it is an ARF report. */
  feedbackLoop: boolean;
}

const COMPLAINT_TYPES = new Set(['abuse', 'fraud']);

async function findMessage(
  store: EmailStore,
  target: InboundTarget,
  original: { schedulerId: string | null; messageIdHdr: string | null },
): Promise<DeliverableMessage | null> {
  const byId = target.verpMessageId ?? original.schedulerId;
  if (byId !== null) {
    const message = await store.loadForDelivery(byId);
    if (message !== null) return message;
  }
  if (original.messageIdHdr === null) return null;
  const ref = await store.findByMessageIdHeader(original.messageIdHdr);
  return ref === null ? null : store.loadForDelivery(ref.id);
}

/** The block about our recipient (a DSN may list several); else the first failure. */
function relevantBlock(
  recipients: readonly DsnRecipient[],
  toEmail: string,
): DsnRecipient | undefined {
  const ours = recipients.filter(
    (block) => block.recipient?.toLowerCase() === toEmail.toLowerCase(),
  );
  const pool = ours.length > 0 ? ours : recipients;
  return (
    pool.find((block) => block.action === 'failed') ??
    pool.find((block) => block.action === 'delayed')
  );
}

const dsnDetail = (block: DsnRecipient, reportingMta: string | null): EventDetail => ({
  dsnAction: block.action,
  enhancedStatus: block.status,
  diagnostic: block.diagnostic?.slice(0, 1000) ?? null,
  remoteMta: block.remoteMta,
  reportingMta,
});

/**
 * Applies one received report (Phase 7 M5): a failed DSN bounces the message (suppression and
 * booking flag per bounce kind), a delayed DSN is only noted, an abuse/fraud ARF is a complaint.
 * Idempotent: a repeated report finds the message already moved and changes nothing.
 */
export async function handleInbound(
  deps: { store: EmailStore; clock: Clock },
  report: InboundReport,
  target: InboundTarget,
): Promise<InboundOutcome> {
  if (target.feedbackLoop && report.kind !== 'ARF') return { action: 'ignored', reason: 'not-arf' };
  if (report.kind === 'AUTO_REPLY') return { action: 'ignored', reason: 'auto-reply' };
  if (report.kind === 'UNKNOWN') return { action: 'ignored', reason: 'unknown' };

  const message = await findMessage(deps.store, target, report.original);
  if (message === null) return { action: 'unmatched' };

  if (report.kind === 'ARF') {
    if (report.feedbackType === null || !COMPLAINT_TYPES.has(report.feedbackType)) {
      return { action: 'ignored', reason: 'feedback-type' };
    }
    const applied = await recordComplaint(deps, {
      messageId: message.id,
      toEmail: message.toEmail,
      detail: {
        feedbackType: report.feedbackType,
        userAgent: report.userAgent,
        sourceIp: report.sourceIp,
      },
    });
    return { action: applied ? 'complained' : 'already-applied', messageId: message.id };
  }

  const block = relevantBlock(report.recipients, message.toEmail);
  if (block?.action === 'delayed') {
    await deps.store.appendEvent(
      message.id,
      { type: 'DEFERRED', detail: dsnDetail(block, report.reportingMta) },
      deps.clock.now(),
    );
    return { action: 'delayed', messageId: message.id };
  }
  if (block === undefined || block.status?.startsWith('5.') !== true) {
    return { action: 'ignored', reason: 'not-a-failure' };
  }
  const applied = await recordBounce(deps, {
    messageId: message.id,
    toEmail: message.toEmail,
    from: ['SENT', 'SENDING'],
    bounce: bounceKindOf(block.status),
    detail: dsnDetail(block, report.reportingMta),
  });
  return { action: applied ? 'bounced' : 'already-applied', messageId: message.id };
}
