import type { TLSSocket } from 'node:tls';

import SMTPConnection from 'nodemailer/lib/smtp-connection';

import type { AttemptResult } from './classify';

export interface TlsInfo {
  version: string | null;
  cipher: string | null;
  /** Certificate verified? Opportunistic TLS (RFC 3207 practice) sends either way. */
  authorized: boolean;
}

export interface SessionTarget {
  host: string;
  port: number;
  /** Implicit TLS from the first byte (relay on 465). */
  secure: boolean;
  /** `opportunistic`: STARTTLS when offered; `none`: never (dev relay, or a host whose TLS broke). */
  starttls: 'opportunistic' | 'none';
  heloName: string;
  localAddress?: string | undefined;
  /**
   * Relay login (your own mailbox, e.g. Gmail). With it, TLS is required (STARTTLS, or `secure`)
   * and the certificate is verified: the password is never sent in the clear.
   */
  auth?: { user: string; pass: string } | undefined;
  /** Verify the relay's certificate when logging in. Only tests turn this off. */
  verifyTls?: boolean | undefined;
}

/** RFC 5321 §4.5.3.2 minimums, lowered sensibly. */
export const SMTP_TIMEOUTS = {
  connectionTimeout: 30_000,
  greetingTimeout: 60_000,
  socketTimeout: 10 * 60_000,
} as const;

/** The session could not be opened; `type` says why (classifyAttempt turns it into DEFERRED). */
export class SessionError extends Error {
  override readonly name = 'SessionError';

  constructor(readonly attempt: Exclude<AttemptResult, { type: 'reply' }>) {
    super(attempt.response);
  }
}

const TIMEOUT_CODES = new Set(['ETIMEDOUT', 'ETIMEOUT']);

interface NodemailerError extends Error {
  code?: string;
  responseCode?: number;
  response?: string;
  rejectedErrors?: NodemailerError[];
}

/** A nodemailer error as an attempt result: an SMTP reply when there was one. */
export function toAttempt(error: unknown): AttemptResult {
  const err = error as NodemailerError;
  // Before the reply check: a relay that can't do the TLS a login requires answers e.g. 502 to
  // STARTTLS, and that is a TLS problem to retry, not a verdict on the recipient.
  if (err.code === 'ETLS') return { type: 'tls', response: err.message };
  const rejected = err.rejectedErrors?.[0];
  const source = rejected ?? err;
  if (typeof source.responseCode === 'number') {
    return {
      type: 'reply',
      code: source.responseCode,
      response: source.response ?? source.message,
    };
  }
  if (err.code !== undefined && TIMEOUT_CODES.has(err.code))
    return { type: 'timeout', response: err.message };
  return { type: 'connection', response: err.message };
}

/** One SMTP connection (EHLO done, STARTTLS when offered), able to send several messages. */
export class SmtpSession {
  messages = 0;
  broken = false;

  private constructor(
    readonly target: SessionTarget,
    private readonly connection: SMTPConnection,
  ) {
    connection.on('error', () => {
      this.broken = true;
    });
    connection.on('end', () => {
      this.broken = true;
    });
  }

  static open(target: SessionTarget): Promise<SmtpSession> {
    const { auth } = target;
    const connection = new SMTPConnection({
      host: target.host,
      port: target.port,
      secure: target.secure,
      // A login always needs TLS; otherwise the target decides.
      ignoreTLS: auth === undefined && target.starttls === 'none',
      requireTLS: auth !== undefined,
      name: target.heloName,
      ...(target.localAddress === undefined ? {} : { localAddress: target.localAddress }),
      ...SMTP_TIMEOUTS,
      // Opportunistic: a self-signed or mismatched certificate still beats plaintext. A login
      // verifies the certificate, so the password only goes to the real server.
      tls: {
        rejectUnauthorized: auth !== undefined && target.verifyTls !== false,
        minVersion: 'TLSv1.2',
      },
      logger: false,
    });
    return new Promise((resolve, reject) => {
      let settled = false;
      const fail = (error: unknown) => {
        if (settled) return;
        settled = true;
        connection.close();
        reject(new SessionError(toAttempt(error) as Exclude<AttemptResult, { type: 'reply' }>));
      };
      const ready = () => {
        if (settled) return;
        settled = true;
        connection.removeListener('error', fail);
        resolve(new SmtpSession(target, connection));
      };
      connection.once('error', fail);
      connection.connect(() => {
        if (auth === undefined) {
          ready();
          return;
        }
        connection.login(auth, (error) => {
          if (error === null) {
            ready();
            return;
          }
          // A 535 is our configuration, not the recipient: defer and retry once it's fixed.
          fail(Object.assign(new Error(`SMTP login failed: ${error.message}`), { code: 'EAUTH' }));
        });
      });
    });
  }

  get tls(): TlsInfo | null {
    // nodemailer keeps the (upgraded) socket private; after STARTTLS it is a TLSSocket.
    const socket = (this.connection as unknown as { _socket?: TLSSocket | null })._socket;
    if (!this.connection.secure || socket === undefined || socket === null) return null;
    return {
      version: socket.getProtocol(),
      cipher: socket.getCipher().name,
      authorized: socket.authorized,
    };
  }

  /** MAIL FROM, RCPT TO, DATA. Never rejects: failures come back as attempt results. */
  send(envelope: { from: string; to: string }, raw: Buffer): Promise<AttemptResult> {
    this.messages += 1;
    return new Promise((resolve) => {
      this.connection.send(envelope, raw, (error, info) => {
        if (error !== null) {
          const attempt = toAttempt(error);
          if (attempt.type !== 'reply') this.broken = true;
          resolve(attempt);
          return;
        }
        const { response } = info;
        resolve({ type: 'reply', code: Number(/^\d{3}/.exec(response)?.[0] ?? 250), response });
      });
    });
  }

  /** RSET between messages on a pooled connection. False when the connection is unusable. */
  reset(): Promise<boolean> {
    if (this.broken) return Promise.resolve(false);
    return new Promise((resolve) => {
      this.connection.reset((error) => {
        if (error !== null) this.broken = true;
        resolve(error === null);
      });
    });
  }

  quit(): void {
    this.broken = true;
    this.connection.quit();
  }

  destroy(): void {
    this.broken = true;
    this.connection.close();
  }
}
