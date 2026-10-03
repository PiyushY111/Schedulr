import { SmtpSession } from './smtp-session';
import type { SessionTarget } from './smtp-session';

export interface PoolOptions {
  /** Connections per host at once (MAILER_MAX_CONN_PER_HOST). */
  maxPerHost: number;
  maxMessagesPerConnection?: number;
  idleMs?: number;
  open?: (target: SessionTarget) => Promise<SmtpSession>;
}

interface HostSlot {
  idle: { session: SmtpSession; timer: NodeJS.Timeout }[];
  active: number;
  waiting: (() => void)[];
}

const MAX_MESSAGES = 100;
const IDLE_MS = 30_000;

const keyOf = (target: SessionTarget) =>
  `${target.host}:${String(target.port)}:${target.starttls}:${String(target.secure)}`;

/**
 * Pooled SMTP sessions per MX host: at most `maxPerHost` at once (callers wait for a free one),
 * reused with RSET up to 100 messages, closed after 30 s idle. A session that saw a connection
 * problem or a 421 is never reused.
 */
export function createSmtpPool({
  maxPerHost,
  maxMessagesPerConnection = MAX_MESSAGES,
  idleMs = IDLE_MS,
  open = (target) => SmtpSession.open(target),
}: PoolOptions) {
  const slots = new Map<string, HostSlot>();
  let closing = false;

  const slotOf = (key: string) => {
    let slot = slots.get(key);
    if (slot === undefined) {
      slot = { idle: [], active: 0, waiting: [] };
      slots.set(key, slot);
    }
    return slot;
  };

  async function acquire(target: SessionTarget): Promise<SmtpSession> {
    if (closing) throw new Error('SMTP pool is closing');
    const slot = slotOf(keyOf(target));
    for (;;) {
      const reusable = slot.idle.pop();
      if (reusable !== undefined) {
        clearTimeout(reusable.timer);
        if (!reusable.session.broken) {
          slot.active += 1;
          return reusable.session;
        }
        continue;
      }
      if (slot.active < maxPerHost) break;
      await new Promise<void>((resolve) => slot.waiting.push(resolve));
    }
    slot.active += 1;
    try {
      return await open(target);
    } catch (error) {
      slot.active -= 1;
      slot.waiting.shift()?.();
      throw error;
    }
  }

  async function release(session: SmtpSession, { reuse }: { reuse: boolean }): Promise<void> {
    const slot = slotOf(keyOf(session.target));
    const keep =
      reuse && !closing && session.messages < maxMessagesPerConnection && (await session.reset());
    if (keep) {
      const timer = setTimeout(() => {
        slot.idle = slot.idle.filter((entry) => entry.session !== session);
        session.quit();
      }, idleMs);
      timer.unref();
      slot.idle.push({ session, timer });
    } else if (reuse) {
      session.quit();
    } else {
      session.destroy();
    }
    slot.active -= 1;
    slot.waiting.shift()?.();
  }

  /** Graceful shutdown: QUIT idle sessions; in-flight ones finish and are then closed. */
  function close(): void {
    closing = true;
    for (const slot of slots.values()) {
      for (const { session, timer } of slot.idle) {
        clearTimeout(timer);
        session.quit();
      }
      slot.idle = [];
    }
  }

  const stats = () =>
    [...slots.entries()].map(([key, slot]) => ({
      key,
      active: slot.active,
      idle: slot.idle.length,
    }));

  return { acquire, release, close, stats };
}

export type SmtpPool = ReturnType<typeof createSmtpPool>;
