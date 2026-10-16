import type { AddressInfo } from 'node:net';

import { SMTPServer } from 'smtp-server';

import type { InboundPayload } from '@scheduler/jobs';
import { toIsoUtc } from '@scheduler/scheduling/time';

import type { Logger } from '../logger';

import { classifyRecipient } from './addresses';

export interface ListenerDeps {
  port: number;
  host?: string;
  /** Banner / greeting name (the mailer's hostname). */
  name: string;
  tls?: { key: string; cert: string } | undefined;
  verpSecret: string;
  returnPathDomains: () => Promise<ReadonlySet<string>>;
  /** True while `ip` may send another message (30 a minute). */
  allowMessage: (ip: string) => Promise<boolean>;
  enqueue: (payload: InboundPayload) => Promise<void>;
  now: () => number;
  logger: Logger;
  /** Tests lower it. */
  maxBytes?: number;
}

/** Accepted size on the wire; RFC 3464 reports are small, but some return the whole message. */
export const MAX_MESSAGE_BYTES = 10 * 1024 * 1024;
/** Decision D8: at most 1 MB is kept and queued (headers and report parts come first). */
export const MAX_KEPT_CHARS = 1_048_576;
const SOCKET_TIMEOUT_MS = 60_000;

const reject = (code: number, message: string) =>
  Object.assign(new Error(message), { responseCode: code });

/**
 * The bounce listener for `bounce.<domain>` (Phase 7 M5). It only accepts our VERP addresses
 * and the feedback-loop address — never an open relay — and answers 250 only once the report
 * is safely queued (451 otherwise, so the sender retries). Parsing happens later, in the worker.
 */
export function createBounceListener(deps: ListenerDeps) {
  const server = new SMTPServer({
    name: deps.name,
    banner: 'Bounce processing only',
    authOptional: true,
    disabledCommands: deps.tls === undefined ? ['AUTH', 'STARTTLS'] : ['AUTH'],
    ...(deps.tls ?? {}),
    size: deps.maxBytes ?? MAX_MESSAGE_BYTES,
    socketTimeout: SOCKET_TIMEOUT_MS,
    logger: false,
    onMailFrom(_address, session, callback) {
      deps.allowMessage(session.remoteAddress).then(
        (allowed) => {
          callback(allowed ? undefined : reject(421, '4.7.0 Too many messages, slow down'));
        },
        (error: unknown) => {
          deps.logger.error({ err: error }, 'Inbound rate limit check failed');
          callback(reject(451, '4.3.0 Temporary failure'));
        },
      );
    },
    onRcptTo(address, _session, callback) {
      deps.returnPathDomains().then(
        (domains) => {
          const recipient = classifyRecipient(address.address, domains, deps.verpSecret);
          callback(recipient.kind === 'unknown' ? reject(550, '5.1.1 No such user') : undefined);
        },
        (error: unknown) => {
          deps.logger.error({ err: error }, 'Could not load the return-path domains');
          callback(reject(451, '4.3.0 Temporary failure'));
        },
      );
    },
    onData(stream, session, callback) {
      const chunks: Buffer[] = [];
      stream.on('data', (chunk: Buffer) => chunks.push(chunk));
      stream.on('end', () => {
        if ((stream as unknown as { sizeExceeded?: boolean }).sizeExceeded === true) {
          callback(reject(552, '5.3.4 Message too big'));
          return;
        }
        const raw = Buffer.concat(chunks).toString('latin1').slice(0, MAX_KEPT_CHARS);
        const receivedAt = toIsoUtc(deps.now());
        const jobs = session.envelope.rcptTo.map((rcpt) =>
          deps.enqueue({
            raw,
            rcpt: rcpt.address.toLowerCase(),
            remoteIp: session.remoteAddress,
            ...(session.hostNameAppearsAs
              ? { heloName: session.hostNameAppearsAs.slice(0, 255) }
              : {}),
            receivedAt,
          }),
        );
        Promise.all(jobs).then(
          () => {
            callback(null, '2.0.0 Report accepted');
          },
          (error: unknown) => {
            deps.logger.error({ err: error }, 'Could not queue an inbound report');
            callback(reject(451, '4.3.0 Try again later'));
          },
        );
      });
    },
  });
  server.on('error', (error) => {
    deps.logger.warn({ err: error }, 'Bounce listener error');
  });

  return {
    async listen(): Promise<number> {
      await new Promise<void>((resolve) =>
        server.listen(deps.port, deps.host ?? '0.0.0.0', resolve),
      );
      return (server.server.address() as AddressInfo).port;
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      }),
  };
}
