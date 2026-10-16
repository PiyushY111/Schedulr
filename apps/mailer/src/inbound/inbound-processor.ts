import { handleInbound, readInbound } from '@scheduler/email-engine';
import type { Clock, EmailStore, InboundOutcome } from '@scheduler/email-engine';
import type { InboundPayload } from '@scheduler/jobs';

import type { Logger } from '../logger';

import { classifyRecipient } from './addresses';
import type { DmarcOutcome } from './dmarc';

/**
 * `email-delivery/inbound`: parse the report and apply it. The VERP RCPT names the message
 * (authoritative); the feedback-loop address relies on the returned headers.
 */
export function createInboundHandler(deps: {
  store: EmailStore;
  clock: Clock;
  verpSecret: string;
  returnPathDomains: () => Promise<ReadonlySet<string>>;
  logger: Logger;
  /** Phase 10 M10: aggregate reports sent to `dmarc@`. */
  ingestDmarc?: (raw: string) => Promise<DmarcOutcome>;
}) {
  return async (
    payload: InboundPayload,
  ): Promise<InboundOutcome | DmarcOutcome | { action: 'tls_rpt_received' }> => {
    const recipient = classifyRecipient(
      payload.rcpt,
      await deps.returnPathDomains(),
      deps.verpSecret,
    );
    if (recipient.kind === 'unknown') return { action: 'unmatched' };
    if (recipient.kind === 'dmarc' && deps.ingestDmarc !== undefined) {
      return deps.ingestDmarc(payload.raw);
    }
    if (recipient.kind === 'dmarc' || recipient.kind === 'tls-rpt') {
      // TLS-RPT JSON parsing is out of scope (Phase 10 M10): noted, not stored.
      deps.logger.info(
        { kind: recipient.kind, remoteIp: payload.remoteIp, bytes: payload.raw.length },
        'Report received but not processed',
      );
      return { action: 'tls_rpt_received' };
    }
    const report = readInbound(payload.raw);
    const outcome = await handleInbound({ store: deps.store, clock: deps.clock }, report, {
      verpMessageId: recipient.kind === 'verp' ? recipient.messageId : null,
      feedbackLoop: recipient.kind === 'feedback-loop',
    });
    deps.logger.info(
      { kind: report.kind, remoteIp: payload.remoteIp, ...outcome },
      'Inbound report processed',
    );
    return outcome;
  };
}

/** 30 messages a minute per peer IP (Redis counter). */
export function createInboundRateLimit(deps: {
  redis: { incr(key: string): Promise<number>; pexpire(key: string, ms: number): Promise<number> };
  now: () => number;
  perMinute?: number;
}) {
  const limit = deps.perMinute ?? 30;
  return async (ip: string): Promise<boolean> => {
    const key = `inbound:rate:${ip}:${String(Math.floor(deps.now() / 60_000))}`;
    const count = await deps.redis.incr(key);
    if (count === 1) await deps.redis.pexpire(key, 120_000);
    return count <= limit;
  };
}
