import type { MimeContext, MimeSource } from '@scheduler/email-engine';

import { systemClock } from '../lib/clock';

import type { AttemptResult } from './classify';
import type { ResolveMx } from './mx-resolver';
import type { SmtpPool } from './smtp-pool';
import { SessionError } from './smtp-session';
import type { SessionTarget, TlsInfo } from './smtp-session';

export interface DeliveryRequest {
  /** Envelope MAIL FROM: the VERP bounce address. */
  envelopeFrom: string;
  recipient: string;
  /** The signed message: never modified from here on. */
  raw: Buffer;
  /** The stored fields `raw` was built from: HTTP APIs that take fields, not MIME, send these. */
  message?: { source: MimeSource; context: MimeContext };
}

export type DeliveryResult =
  | { kind: 'attempt'; result: AttemptResult; mxHost: string | null; tls: TlsInfo | null }
  | { kind: 'null-mx' }
  | { kind: 'nxdomain' };

export interface Transport {
  deliver(request: DeliveryRequest): Promise<DeliveryResult>;
}

/** A 421 means the server is closing this channel: do not reuse the connection. */
const SERVICE_CLOSING = 421;

async function sendOver(
  pool: SmtpPool,
  target: SessionTarget,
  request: DeliveryRequest,
): Promise<DeliveryResult> {
  const session = await pool.acquire(target);
  const result = await session.send(
    { from: request.envelopeFrom, to: request.recipient },
    request.raw,
  );
  const tls = session.tls;
  const reuse = result.type === 'reply' && result.code !== SERVICE_CLOSING;
  await pool.release(session, { reuse });
  return { kind: 'attempt', result, mxHost: target.host, tls };
}

const TLS_FALLBACK_MS = 60 * 60_000;

/**
 * Direct delivery to the recipient's MX hosts on port 25, in priority order. A host that cannot
 * be reached is skipped for the next one; once a host has answered, its reply stands (trying
 * another host after DATA could deliver twice). A host whose STARTTLS broke is tried without TLS
 * on the next attempt (opportunistic TLS; MTA-STS enforcement is Phase 10).
 */
export function createDirectTransport(deps: {
  resolveMx: ResolveMx;
  pool: SmtpPool;
  heloName: string;
  localAddress?: string | undefined;
  /** 25 in production; tests point it at a fake server. */
  port?: number;
  now?: () => number;
}): Transport {
  const port = deps.port ?? 25;
  const now = deps.now ?? systemClock.now;
  const brokenTls = new Map<string, number>();

  return {
    async deliver(request) {
      const domain = request.recipient.slice(request.recipient.lastIndexOf('@') + 1);
      const mx = await deps.resolveMx(domain);
      if (mx.kind === 'null-mx' || mx.kind === 'nxdomain') return { kind: mx.kind };
      if (mx.kind === 'temp-fail') {
        return {
          kind: 'attempt',
          result: { type: 'connection', response: `DNS: ${mx.error}` },
          mxHost: null,
          tls: null,
        };
      }
      let lastFailure: DeliveryResult | undefined;
      for (const { exchange } of mx.hosts) {
        const tlsBroken = (brokenTls.get(exchange) ?? 0) > now();
        const target: SessionTarget = {
          host: exchange,
          port,
          secure: false,
          starttls: tlsBroken ? 'none' : 'opportunistic',
          heloName: deps.heloName,
          localAddress: deps.localAddress,
        };
        try {
          return await sendOver(deps.pool, target, request);
        } catch (error) {
          if (!(error instanceof SessionError)) throw error;
          if (error.attempt.type === 'tls') brokenTls.set(exchange, now() + TLS_FALLBACK_MS);
          lastFailure = { kind: 'attempt', result: error.attempt, mxHost: exchange, tls: null };
        }
      }
      return (
        lastFailure ?? {
          kind: 'attempt',
          result: { type: 'connection', response: 'No MX host' },
          mxHost: null,
          tls: null,
        }
      );
    },
  };
}

/** Relay mode: everything to one smarthost (Mailpit in dev/CI). */
export function createRelayTransport(deps: {
  pool: SmtpPool;
  host: string;
  port: number;
  secure: boolean;
  heloName: string;
  /** SMTP_RELAY_USER / SMTP_RELAY_PASS: log in to your own mailbox (TLS required). */
  auth?: { user: string; pass: string } | undefined;
  verifyTls?: boolean;
}): Transport {
  const target: SessionTarget = {
    host: deps.host,
    port: deps.port,
    secure: deps.secure,
    starttls: deps.secure || deps.auth !== undefined ? 'opportunistic' : 'none',
    heloName: deps.heloName,
    auth: deps.auth,
    verifyTls: deps.verifyTls,
  };
  return {
    async deliver(request) {
      try {
        return await sendOver(deps.pool, target, request);
      } catch (error) {
        if (!(error instanceof SessionError)) throw error;
        return { kind: 'attempt', result: error.attempt, mxHost: deps.host, tls: null };
      }
    },
  };
}
