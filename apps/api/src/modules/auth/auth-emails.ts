import type { Queue } from 'bullmq';

import { enqueueAuthEmail } from '../../lib/auth-mail';
import type { CoHostInviteEmail } from '../team/team.service';
import type { VerificationService } from '../verification/verification.service';

import type { UserRecord } from './user.repository';

export interface TwoFactorNotice {
  event: 'enabled' | 'disabled' | 'recovery-code-used' | 'too-many-attempts';
  /** recovery-code-used: unused codes left. */
  recoveryCodesLeft?: number;
}

export interface AuthEmailsDeps {
  verification: VerificationService;
  emailQueue: Pick<Queue, 'name' | 'add'>;
  /** WEB_PUBLIC_URL: links open the web app, which POSTs the token to the API. */
  webUrl: string;
}

/** Issues the token and queues the email; the worker renders and sends it. */
export function createAuthEmails({ verification, emailQueue, webUrl }: AuthEmailsDeps) {
  const link = (path: string, token: string) => {
    const url = new URL(path, webUrl);
    url.searchParams.set('token', token);
    return url.toString();
  };

  return {
    async sendVerification(user: UserRecord): Promise<void> {
      const { token, tokenId } = await verification.issue(user.id, 'EMAIL_VERIFY');
      await enqueueAuthEmail(emailQueue, {
        kind: 'verify-email',
        to: user.email,
        data: { name: user.name, link: link('/auth/verify', token) },
        dedupeId: tokenId,
      });
    },

    async sendPasswordReset(user: UserRecord): Promise<void> {
      const { token, tokenId } = await verification.issue(user.id, 'PASSWORD_RESET');
      await enqueueAuthEmail(emailQueue, {
        kind: 'reset-password',
        to: user.email,
        data: { name: user.name, link: link('/auth/reset', token) },
        dedupeId: tokenId,
      });
    },

    /** The confirmation link goes to the NEW address: proves the owner controls it. */
    async sendEmailChange(user: UserRecord, newEmail: string): Promise<void> {
      const { token, tokenId } = await verification.issue(user.id, 'EMAIL_CHANGE', { newEmail });
      await enqueueAuthEmail(emailQueue, {
        kind: 'email-change',
        to: newEmail,
        data: { name: user.name, link: link('/app/settings/confirm-email', token) },
        dedupeId: tokenId,
      });
    },

    /** Tells the OLD address the email moved, so a hijack does not go unnoticed. */
    async sendEmailChangedNotice(previousEmail: string, user: UserRecord, eventId: string) {
      await enqueueAuthEmail(emailQueue, {
        kind: 'email-changed-notice',
        to: previousEmail,
        data: { name: user.name, newEmail: user.email },
        dedupeId: eventId,
      });
    },

    /**
     * Phase 13 M0: the token sits in the path (`/auth/invite/<token>`); the page only reads the
     * invite with it, and accepting is a POST. A resend has a new token, hence a new job id.
     */
    async sendCoHostInvite({ invite, token, inviterName }: CoHostInviteEmail): Promise<void> {
      await enqueueAuthEmail(emailQueue, {
        kind: 'co-host-invite',
        to: invite.email,
        data: {
          name: invite.name ?? invite.email,
          inviterName,
          link: new URL(`/auth/invite/${token.token}`, webUrl).toString(),
        },
        dedupeId: `${invite.id}-${token.tokenHash.slice(0, 16)}`,
      });
    },

    /**
     * F01: a two-factor change or warning, to the account address. `eventId` makes it idempotent
     * (e.g. one "too many wrong codes" email per challenge).
     */
    async sendTwoFactorNotice(
      user: UserRecord,
      notice: TwoFactorNotice,
      eventId: string,
    ): Promise<void> {
      await enqueueAuthEmail(emailQueue, {
        kind: 'two-factor-notice',
        to: user.email,
        data: {
          name: user.name,
          twoFactorEvent: notice.event,
          ...(notice.recoveryCodesLeft === undefined
            ? {}
            : { recoveryCodesLeft: notice.recoveryCodesLeft }),
        },
        dedupeId: eventId,
      });
    },

    /** `eventId` makes the notice idempotent (e.g. the reset token that caused it). */
    async sendPasswordChanged(user: UserRecord, eventId: string): Promise<void> {
      await enqueueAuthEmail(emailQueue, {
        kind: 'password-changed',
        to: user.email,
        data: { name: user.name },
        dedupeId: eventId,
      });
    },
  };
}

export type AuthEmails = ReturnType<typeof createAuthEmails>;
