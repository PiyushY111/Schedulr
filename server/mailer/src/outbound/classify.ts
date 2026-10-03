import { bounceKindOf } from '@scheduler/email-engine';

/** What one delivery attempt means for the message (Phase 7 M4 reply table). */
export type Outcome =
  | { kind: 'sent'; response: string }
  | { kind: 'deferred'; response: string; reason: 'reply' | 'connection' | 'timeout' | 'tls' }
  | {
      kind: 'bounced';
      bounce: 'hard' | 'soft' | 'policy';
      response: string;
      enhanced: string | null;
    }
  | { kind: 'failed'; response: string; reason: 'null_mx' | 'expired' | 'local' };

/** An SMTP reply, or the reason there was none. */
export type AttemptResult =
  | { type: 'reply'; code: number; response: string }
  | { type: 'connection' | 'timeout' | 'tls'; response: string };

const ENHANCED = /\b([245])\.(\d{1,3})\.(\d{1,3})\b/;
const HTTP_LIKE = { success: 200, transient: 400, permanent: 500, end: 600 } as const;

export const enhancedStatus = (response: string): string | null => {
  const match = ENHANCED.exec(response);
  return match === null ? null : `${match[1] ?? ''}.${match[2] ?? ''}.${match[3] ?? ''}`;
};

export function classifyAttempt(result: AttemptResult): Outcome {
  if (result.type !== 'reply') {
    return { kind: 'deferred', response: result.response, reason: result.type };
  }
  const { code, response } = result;
  if (code >= HTTP_LIKE.success && code < HTTP_LIKE.transient) return { kind: 'sent', response };
  if (code < HTTP_LIKE.permanent) return { kind: 'deferred', response, reason: 'reply' };
  if (code >= HTTP_LIKE.end) return { kind: 'deferred', response, reason: 'reply' };

  // Mailbox full is soft; 5.7.x (spam, auth, blocklist) is about us, never the recipient's
  // fault; bad mailbox/domain/disabled and any other 5xx are hard.
  const enhanced = enhancedStatus(response);
  return { kind: 'bounced', bounce: bounceKindOf(enhanced), response, enhanced };
}
