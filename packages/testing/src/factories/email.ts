import { randomBytes, randomUUID } from 'node:crypto';

import type { Prisma } from '@scheduler/db';

const suffix = () => randomBytes(4).toString('hex');

/** A QUEUED transactional message (not persisted): pass to `prisma.emailMessage.create`. */
export function buildEmailMessage(
  overrides: Partial<Prisma.EmailMessageUncheckedCreateInput> = {},
): Prisma.EmailMessageUncheckedCreateInput {
  return {
    messageIdHdr: `<${randomUUID()}@mail.scheduler.test>`,
    toEmail: `invitee-${suffix()}@example.test`,
    fromEmail: 'bookings@scheduler.test',
    subject: 'Confirmed: Meeting',
    category: 'TRANSACTIONAL',
    templateKey: 'booking.confirmed.invitee',
    htmlBody: '<p>Confirmed</p>',
    textBody: 'Confirmed',
    ...overrides,
  };
}

/** A hard-bounce suppression of every category (not persisted). */
export function buildSuppression(
  overrides: Partial<Prisma.SuppressionUncheckedCreateInput> = {},
): Prisma.SuppressionUncheckedCreateInput {
  return {
    email: `bounced-${suffix()}@example.test`,
    scope: 'ALL',
    reason: 'HARD_BOUNCE',
    ...overrides,
  };
}

/** A sending domain with placeholder key material (not persisted, not a usable key). */
export function buildEmailDomain(
  overrides: Partial<Prisma.EmailDomainUncheckedCreateInput> = {},
): Prisma.EmailDomainUncheckedCreateInput {
  const domain = `mail-${suffix()}.scheduler.test`;
  return {
    domain,
    returnPathDomain: `bounce.${domain}`,
    dkimSelector: 's2026a',
    encryptedDkimKey: 'v1.test-iv.test-ciphertext.test-tag',
    dkimPublicKey: 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAtest',
    ...overrides,
  };
}
