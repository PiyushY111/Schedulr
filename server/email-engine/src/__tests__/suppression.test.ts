import { describe, expect, it } from 'vitest';

import { CATEGORY_PRIORITY, suppressionBlocks } from '../categories';
import { bookingDedupeKey } from '../dedupe';
import { isSuppressed, suppress, unsuppress } from '../suppression';
import type { EmailCategory, SuppressionReason, SuppressionScope } from '../types';

import { fakeStore } from './fake-store';

const EMAIL = 'ada@example.test';

describe('suppression matrix', () => {
  it.each<[SuppressionScope, SuppressionReason, EmailCategory, boolean]>([
    ['ALL', 'HARD_BOUNCE', 'ACCOUNT', true],
    ['ALL', 'COMPLAINT', 'ACCOUNT', true],
    ['ALL', 'MANUAL', 'ACCOUNT', true],
    ['ALL', 'UNSUBSCRIBE', 'ACCOUNT', false],
    ['ALL', 'UNSUBSCRIBE', 'TRANSACTIONAL', true],
    ['ALL', 'HARD_BOUNCE', 'TRANSACTIONAL', true],
    ['ALL', 'UNSUBSCRIBE', 'REMINDER', true],
    ['REMINDER', 'UNSUBSCRIBE', 'TRANSACTIONAL', false],
    ['REMINDER', 'UNSUBSCRIBE', 'ACCOUNT', false],
    ['REMINDER', 'UNSUBSCRIBE', 'REMINDER', true],
    ['ALL', 'HARD_BOUNCE', 'DIGEST', true],
    ['REMINDER', 'UNSUBSCRIBE', 'DIGEST', false],
    ['ALL', 'HARD_BOUNCE', 'TEST', true],
    ['ALL', 'UNSUBSCRIBE', 'ALERT', false],
    ['ALL', 'HARD_BOUNCE', 'ALERT', true],
    ['REMINDER', 'UNSUBSCRIBE', 'ALERT', false],
  ])('%s/%s × %s → blocked: %s', (scope, reason, category, blocked) => {
    expect(suppressionBlocks({ scope, reason }, category)).toBe(blocked);
  });

  it('isSuppressed checks every row of the address', async () => {
    const store = fakeStore([
      { email: EMAIL, scope: 'REMINDER', reason: 'UNSUBSCRIBE' },
      { email: EMAIL, scope: 'ALL', reason: 'UNSUBSCRIBE' },
    ]);

    expect(await isSuppressed(store, EMAIL, 'REMINDER')).toBe(true);
    expect(await isSuppressed(store, EMAIL, 'TRANSACTIONAL')).toBe(true);
    expect(await isSuppressed(store, EMAIL, 'ACCOUNT')).toBe(false);
    expect(await isSuppressed(fakeStore(), EMAIL, 'ACCOUNT')).toBe(false);
  });
});

describe('suppress', () => {
  it('records a new suppression', async () => {
    const store = fakeStore();

    await suppress(store, {
      email: EMAIL,
      scope: 'ALL',
      reason: 'HARD_BOUNCE',
      sourceMessageId: 'm1',
    });

    expect(store.saveSuppression).toHaveBeenCalledWith(
      expect.objectContaining({ reason: 'HARD_BOUNCE', sourceMessageId: 'm1' }),
    );
  });

  it('upgrades an unsubscribe to a bounce (which also blocks account mail)', async () => {
    const store = fakeStore([{ email: EMAIL, scope: 'ALL', reason: 'UNSUBSCRIBE' }]);

    await suppress(store, { email: EMAIL, scope: 'ALL', reason: 'HARD_BOUNCE' });

    expect(store.saveSuppression).toHaveBeenCalledOnce();
  });

  it('keeps an existing bounce when an unsubscribe or another bounce arrives', async () => {
    const store = fakeStore([{ email: EMAIL, scope: 'ALL', reason: 'HARD_BOUNCE' }]);

    await suppress(store, { email: EMAIL, scope: 'ALL', reason: 'UNSUBSCRIBE' });
    await suppress(store, { email: EMAIL, scope: 'ALL', reason: 'COMPLAINT' });

    expect(store.saveSuppression).not.toHaveBeenCalled();
  });

  it('treats scopes independently', async () => {
    const store = fakeStore([{ email: EMAIL, scope: 'REMINDER', reason: 'UNSUBSCRIBE' }]);

    await suppress(store, { email: EMAIL, scope: 'ALL', reason: 'UNSUBSCRIBE' });

    expect(store.saveSuppression).toHaveBeenCalledOnce();
  });

  it('unsuppress removes the (email, scope) row', async () => {
    const store = fakeStore();

    expect(await unsuppress(store, EMAIL, 'REMINDER')).toBe(true);
    expect(store.deleteSuppression).toHaveBeenCalledWith(EMAIL, 'REMINDER');
  });
});

describe('categories and dedupe keys', () => {
  it('account mail runs before transactional, reminders last', () => {
    expect(CATEGORY_PRIORITY).toEqual({
      ACCOUNT: 1,
      TRANSACTIONAL: 2,
      REMINDER: 3,
      DIGEST: 4,
      TEST: 2,
      ALERT: 1,
    });
  });

  it('builds the booking dedupe keys', () => {
    expect(bookingDedupeKey.confirmed('b1', 'invitee')).toBe('booking:b1:confirmed:invitee');
    expect(bookingDedupeKey.rescheduled('b1', 2, 'owner')).toBe('booking:b1:rescheduled:2:owner');
    expect(bookingDedupeKey.cancelled('b1', 'guest:g@x.test')).toBe(
      'booking:b1:cancelled:guest:g@x.test',
    );
  });
});
