import { describe, expect, it, vi } from 'vitest';

import { ConflictError, NotFoundError } from '../../../lib/errors';
import type { PushDeviceRow, PushSubscriptionRepository } from '../push.repository';
import { createPushService } from '../push.service';

const USER = '11111111-1111-4111-8111-111111111111';
const KEY =
  'BHPn9-XjDujDUA_s-IJ0-qNPNzJGZ1_W2ngIPfybLBw8zkfCrX4uK48dDCaB2jzTBhrYnZSA79CfcWuHshiZadI';
const input = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
  expirationTime: 1_800_000_000_000,
  keys: { p256dh: 'p'.repeat(87), auth: 'a'.repeat(22) },
};
const device: PushDeviceRow = {
  id: 'dev-1',
  endpoint: input.endpoint,
  userAgent: 'Firefox',
  lastSuccessAt: null,
  createdAt: new Date('2026-10-01T12:00:00.000Z'),
};

function setup({ configured = true, devices = [device] } = {}) {
  const publicKey = configured ? KEY : undefined;
  const repository: PushSubscriptionRepository = {
    upsert: vi.fn(() => Promise.resolve(device)),
    removeByEndpoint: vi.fn(() => Promise.resolve(true)),
    removeById: vi.fn(() => Promise.resolve(true)),
    list: vi.fn(() => Promise.resolve(devices)),
  };
  const enqueueTest = vi.fn(() => Promise.resolve());
  const testLimit = vi.fn(() => Promise.resolve());
  const service = createPushService({ repository, publicKey, enqueueTest, testLimit });
  return { service, repository, enqueueTest, testLimit };
}

describe('PushService', () => {
  it('serves the VAPID public key, or null when push is not configured', () => {
    expect(setup().service.publicKey()).toEqual({ publicKey: KEY });
    expect(setup({ configured: false }).service.publicKey()).toEqual({ publicKey: null });
  });

  it('upserts a subscription by endpoint with a trimmed user agent and its expiry', async () => {
    const { service, repository } = setup();

    const view = await service.subscribe(USER, input, 'x'.repeat(500));

    expect(repository.upsert).toHaveBeenCalledWith({
      userId: USER,
      endpoint: input.endpoint,
      p256dh: input.keys.p256dh,
      auth: input.keys.auth,
      userAgent: 'x'.repeat(300),
      expiresAt: new Date(1_800_000_000_000),
    });
    expect(view).toEqual({
      id: 'dev-1',
      endpoint: input.endpoint,
      userAgent: 'Firefox',
      lastSuccessAt: null,
      createdAt: '2026-10-01T12:00:00.000Z',
    });
  });

  it('removes a device of the owner only', async () => {
    const { service, repository } = setup();
    vi.mocked(repository.removeById).mockResolvedValueOnce(false);

    await expect(service.removeDevice(USER, 'someone-else')).rejects.toBeInstanceOf(NotFoundError);
    await service.unsubscribe(USER, input.endpoint);
    expect(repository.removeByEndpoint).toHaveBeenCalledWith(USER, input.endpoint);
  });

  it('sends a test push to every device, rate limited', async () => {
    const { service, enqueueTest, testLimit } = setup();

    await service.sendTest(USER);

    expect(testLimit).toHaveBeenCalledWith(USER);
    expect(enqueueTest).toHaveBeenCalledWith(USER);
  });

  it('refuses a test without push configured or without any device', async () => {
    await expect(setup({ configured: false }).service.sendTest(USER)).rejects.toBeInstanceOf(
      ConflictError,
    );
    await expect(setup({ devices: [] }).service.sendTest(USER)).rejects.toBeInstanceOf(
      ConflictError,
    );
  });
});
