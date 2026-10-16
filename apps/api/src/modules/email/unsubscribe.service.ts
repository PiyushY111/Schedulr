import { verifyUnsubscribeToken } from '@scheduler/email-engine/unsubscribe';

import { NotFoundError } from '../../lib/errors';

import type { UnsubscribeRepository } from './unsubscribe.repository';

export interface UnsubscribeView {
  /** Masked (`s***@example.org`): the link may have been forwarded. */
  email: string;
  scope: 'REMINDER';
}

/** `s***@example.org`; a one-letter local part stays masked too. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  const local = email.slice(0, at);
  return `${local.slice(0, 1)}***${email.slice(at)}`;
}

/**
 * Reminder unsubscribe links (RFC 8058). The token is an HMAC capability: no session, no CSRF.
 * An invalid token is a plain 404, never a hint about which addresses exist.
 */
export function createUnsubscribeService(deps: {
  repository: UnsubscribeRepository;
  secret: string;
}) {
  const claimsOf = (token: string) => {
    const claims = verifyUnsubscribeToken(token, deps.secret);
    if (claims === null) throw new NotFoundError('Unsubscribe link not found');
    return claims;
  };

  return {
    view(token: string): UnsubscribeView {
      const { email, scope } = claimsOf(token);
      return { email: maskEmail(email), scope };
    },

    async unsubscribe(token: string): Promise<UnsubscribeView> {
      const { email, scope } = claimsOf(token);
      await deps.repository.suppressReminders(email);
      return { email: maskEmail(email), scope };
    },
  };
}

export type UnsubscribeService = ReturnType<typeof createUnsubscribeService>;
