import type { AddressInfo, Socket } from 'node:net';

import { SMTPServer } from 'smtp-server';
import type { SMTPServerSession } from 'smtp-server';

/** What the fake server answers after DATA (or at RCPT for 5xx), or `drop` to cut the socket. */
export type SmtpScript = (recipient: string) => { code: number; message: string } | 'drop';

export interface ReceivedMessage {
  mailFrom: string;
  recipients: string[];
  raw: Buffer;
  secure: boolean;
}

export interface FakeSmtp {
  port: number;
  received: ReceivedMessage[];
  /** Connections opened so far (pooling assertions). */
  connections: () => number;
  close: () => Promise<void>;
}

export interface FakeSmtpOptions {
  /** Offer STARTTLS (smtp-server's built-in self-signed test certificate). */
  tls?: boolean;
  /** Reply after DATA (once per message). */
  script?: SmtpScript;
  /** Reject at RCPT TO instead (4xx/5xx), before any DATA. */
  rcpt?: (recipient: string) => { code: number; message: string } | null;
  /** Hold DATA for this long before answering (lock / graceful-shutdown tests). */
  dataDelayMs?: number;
  /** Require AUTH with these credentials (needs `tls`: AUTH is only offered after STARTTLS). */
  auth?: { user: string; pass: string };
}

const OK: SmtpScript = () => ({ code: 250, message: '2.0.0 OK queued' });

const smtpError = (code: number, message: string) =>
  Object.assign(new Error(message), { responseCode: code });

/**
 * An in-process SMTP server built on smtp-server for delivery tests. RCPT is accepted unless
 * `rcpt` rejects it; DATA gets the script's reply (or the socket is destroyed for `drop`).
 */
export async function startFakeSmtp({
  tls = false,
  script = OK,
  rcpt,
  dataDelayMs = 0,
  auth,
}: FakeSmtpOptions = {}): Promise<FakeSmtp> {
  const received: ReceivedMessage[] = [];
  let connections = 0;
  const sockets = new Map<number, Socket>();
  const server = new SMTPServer({
    authOptional: auth === undefined,
    disabledCommands: [
      ...(tls ? [] : ['STARTTLS']),
      ...(auth === undefined || !tls ? ['AUTH'] : []),
    ],
    logger: false,
    onAuth(credentials, _session, callback) {
      const ok =
        auth !== undefined &&
        credentials.username === auth.user &&
        credentials.password === auth.pass;
      if (ok) {
        callback(null, { user: credentials.username });
        return;
      }
      callback(smtpError(535, '5.7.8 Username and Password not accepted'));
    },
    onConnect(_session, callback) {
      connections += 1;
      callback();
    },
    onRcptTo(address, _session, callback) {
      const reply = rcpt?.(address.address) ?? null;
      callback(reply === null ? undefined : smtpError(reply.code, reply.message));
    },
    onData(stream, session: SMTPServerSession, callback) {
      const chunks: Buffer[] = [];
      stream.on('data', (chunk: Buffer) => chunks.push(chunk));
      stream.on('end', () => {
        const recipients = session.envelope.rcptTo.map((rcpt) => rcpt.address);
        const reply = script(recipients[0] ?? '');
        setTimeout(() => {
          if (reply === 'drop') {
            sockets.get(session.remotePort)?.destroy();
            return;
          }
          if (reply.code >= 400) {
            callback(smtpError(reply.code, reply.message));
            return;
          }
          received.push({
            mailFrom: session.envelope.mailFrom === false ? '' : session.envelope.mailFrom.address,
            recipients,
            raw: Buffer.concat(chunks),
            secure: session.secure,
          });
          callback(null, reply.message);
        }, dataDelayMs);
      });
    },
  });
  server.server.on('connection', (socket: Socket) => {
    if (socket.remotePort !== undefined) sockets.set(socket.remotePort, socket);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.server.address() as AddressInfo;
  return {
    port,
    received,
    connections: () => connections,
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets.values()) socket.destroy();
        server.close(() => {
          resolve();
        });
      }),
  };
}
