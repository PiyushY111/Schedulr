import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PrismaClient } from '@scheduler/db';
import {
  createEmailQueue,
  createSendEmail,
  templateRenderer,
  TemplateDataError,
} from '@scheduler/email-engine';
import type { SendEmail } from '@scheduler/email-engine';
import { createPrismaEmailStore } from '@scheduler/email-engine/store';
import { AUTH_EMAIL_KINDS } from '@scheduler/jobs';
import type { SendAuthEmailPayload } from '@scheduler/jobs';
import { truncateAll } from '@scheduler/testing';

import { getTestPrisma, silentLogger } from '../../__tests__/helpers';
import { sendAuthEmail } from '../auth-email';

const LINK = 'https://app.example.com/auth/verify?token=secret-token-value';
const data = {
  name: 'Jane',
  link: LINK,
  newEmail: 'jane@new.example.com',
  inviterName: 'Asha Rao',
  twoFactorEvent: 'enabled' as const,
};

let prisma: PrismaClient;
let sendEmail: SendEmail;

beforeAll(() => {
  prisma = getTestPrisma();
  sendEmail = createSendEmail({
    store: createPrismaEmailStore(prisma),
    // Delivery is the mailer's job; here only the stored message matters.
    queue: createEmailQueue({
      name: 'email-delivery',
      add: vi.fn(),
      getJob: vi.fn().mockResolvedValue(undefined),
    }),
    renderer: templateRenderer,
    clock: { now: () => Date.UTC(2026, 9, 4, 10) },
    logger: silentLogger,
    sender: {
      fromEmail: 'notifications@example.com',
      fromName: 'Schedulr',
      domain: 'example.com',
    },
  });
});

afterAll(async () => {
  await prisma.$disconnect();
});

beforeEach(async () => {
  await truncateAll(prisma);
});

describe('auth emails through the engine', () => {
  it.each(AUTH_EMAIL_KINDS)(
    '%s is stored as an ACCOUNT message from its registry template',
    async (kind) => {
      const payload: SendAuthEmailPayload = { kind, to: 'jane@example.com', data };

      const { messageId, status } = await sendAuthEmail(sendEmail, payload, `send-auth-${kind}`);

      const message = await prisma.emailMessage.findUniqueOrThrow({ where: { id: messageId } });
      expect(status).toBe('QUEUED');
      expect(message).toMatchObject({
        category: 'ACCOUNT',
        templateKey: `account.${kind}`,
        dedupeKey: `send-auth-${kind}`,
      });
    },
  );

  it('F01: a two-factor notice carries the event and the codes left, and needs the event', async () => {
    const { messageId } = await sendAuthEmail(
      sendEmail,
      {
        kind: 'two-factor-notice',
        to: 'jane@example.com',
        data: { name: 'Jane', twoFactorEvent: 'recovery-code-used', recoveryCodesLeft: 3 },
      },
      'send-auth-two-factor-notice-used',
    );

    const message = await prisma.emailMessage.findUniqueOrThrow({ where: { id: messageId } });
    expect(message.subject).toBe('A recovery code was used to sign in');
    expect(message.textBody).toContain('3 recovery codes are left');
    expect(() =>
      sendAuthEmail(
        sendEmail,
        { kind: 'two-factor-notice', to: 'jane@example.com', data: { name: 'Jane' } },
        'x',
      ),
    ).toThrow('twoFactorEvent');
  });

  it('puts the token link into the verify and reset emails', async () => {
    for (const kind of ['verify-email', 'reset-password'] as const) {
      const { messageId } = await sendAuthEmail(
        sendEmail,
        { kind, to: 'jane@example.com', data },
        undefined,
      );
      const message = await prisma.emailMessage.findUniqueOrThrow({ where: { id: messageId } });

      expect(message.textBody).toContain(LINK);
      expect(message.htmlBody).toContain('secret-token-value');
    }
  });

  it('names the inviting owner and the 7-day expiry in a co-host invite', async () => {
    const { messageId } = await sendAuthEmail(
      sendEmail,
      { kind: 'co-host-invite', to: 'jane@example.com', data },
      undefined,
    );
    const message = await prisma.emailMessage.findUniqueOrThrow({ where: { id: messageId } });

    expect(message.subject).toBe('Asha Rao invited you to co-host on Schedulr');
    expect(message.textBody).toContain(LINK);
    expect(message.textBody).toContain('7 days');
  });

  it('refuses a verify email without a link', async () => {
    await expect(
      sendAuthEmail(
        sendEmail,
        { kind: 'verify-email', to: 'jane@example.com', data: { name: 'Jane' } },
        undefined,
      ),
    ).rejects.toBeInstanceOf(TemplateDataError);
  });
});
