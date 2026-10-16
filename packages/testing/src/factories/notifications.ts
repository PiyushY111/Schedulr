import { randomBytes } from 'node:crypto';

import type { Prisma } from '@scheduler/db';

const suffix = () => randomBytes(4).toString('hex');

/** A global (no event type) invitee confirmation override (not persisted). */
export function buildNotificationTemplate(
  ownerId: string,
  overrides: Partial<Prisma.NotificationTemplateUncheckedCreateInput> = {},
): Prisma.NotificationTemplateUncheckedCreateInput {
  return {
    ownerId,
    trigger: 'BOOKING_CONFIRMED',
    audience: 'INVITEE',
    subject: 'See you soon, {{ invitee.first_name }}',
    body: 'Hi {{ invitee.name }},\n\nYour **{{ event.title }}** is booked.',
    ...overrides,
  };
}

/** A browser subscription with placeholder keys (not persisted; not a usable push target). */
export function buildPushSubscription(
  userId: string,
  overrides: Partial<Prisma.PushSubscriptionUncheckedCreateInput> = {},
): Prisma.PushSubscriptionUncheckedCreateInput {
  return {
    userId,
    endpoint: `https://push.example.test/send/${suffix()}`,
    p256dh:
      'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
    auth: 'tBHItJI5svbpez7KI4CCXg',
    userAgent: 'Mozilla/5.0 (test)',
    ...overrides,
  };
}

/** Built-in feedback for a booking (not persisted). */
export function buildBookingFeedback(
  bookingId: string,
  overrides: Partial<Prisma.BookingFeedbackUncheckedCreateInput> = {},
): Prisma.BookingFeedbackUncheckedCreateInput {
  return { bookingId, rating: 5, comment: 'Great call', ...overrides };
}

/** A DKIM key row with placeholder material (not persisted, not a usable key). */
export function buildDkimKey(
  domainId: string,
  overrides: Partial<Prisma.DkimKeyUncheckedCreateInput> = {},
): Prisma.DkimKeyUncheckedCreateInput {
  return {
    domainId,
    selector: `s${suffix()}`,
    publicKey: 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAtest',
    encryptedPrivateKey: 'v1.test-iv.test-ciphertext.test-tag',
    ...overrides,
  };
}
