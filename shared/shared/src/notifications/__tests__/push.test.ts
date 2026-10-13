import { describe, expect, it } from 'vitest';

import { pushSubscriptionSchema, pushUnsubscribeSchema } from '../push';

const subscription = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
  keys: {
    p256dh:
      'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
    auth: 'tBHItJI5svbpez7KI4CCXg',
  },
};

describe('pushSubscriptionSchema (PushSubscription.toJSON())', () => {
  it('accepts a browser subscription, with or without an expiry', () => {
    expect(pushSubscriptionSchema.safeParse(subscription).success).toBe(true);
    expect(
      pushSubscriptionSchema.safeParse({ ...subscription, expirationTime: 1_800_000_000_000 })
        .success,
    ).toBe(true);
    expect(
      pushSubscriptionSchema.safeParse({ ...subscription, expirationTime: null }).success,
    ).toBe(true);
  });

  it('refuses a non-https endpoint and malformed keys', () => {
    expect(
      pushSubscriptionSchema.safeParse({ ...subscription, endpoint: 'http://push.example.test/x' })
        .success,
    ).toBe(false);
    expect(
      pushSubscriptionSchema.safeParse({ ...subscription, keys: { p256dh: 'x', auth: 'y' } })
        .success,
    ).toBe(false);
  });

  it('unsubscribe takes the endpoint', () => {
    expect(pushUnsubscribeSchema.safeParse({ endpoint: subscription.endpoint }).success).toBe(true);
    expect(pushUnsubscribeSchema.safeParse({}).success).toBe(false);
  });
});
