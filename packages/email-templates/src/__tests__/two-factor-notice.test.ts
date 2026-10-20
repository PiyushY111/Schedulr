import { describe, expect, it } from 'vitest';

import { registry } from '../registry';
import { renderTemplate } from '../render';

/** F01: every change to two-factor sign-in is announced to the account address. */
const base = { name: 'Asha Rao' };

describe('account.two-factor-notice', () => {
  it.each([
    ['enabled', 'Two-factor sign-in is on', 'other devices were signed out'],
    ['disabled', 'Two-factor sign-in was turned off', 'only your password'],
    ['too-many-attempts', 'Someone entered wrong sign-in codes', 'we stopped that sign-in'],
  ] as const)(
    '%s: says what happened and what to do if it was not you',
    async (event, subject, says) => {
      const rendered = await renderTemplate('account.two-factor-notice', { ...base, event });

      expect(rendered.subject).toBe(subject);
      expect(rendered.text).toContain(says);
      expect(rendered.text).toContain("If this wasn't you, reset your password");
    },
  );

  it('a used recovery code says how many are left', async () => {
    const one = await renderTemplate('account.two-factor-notice', {
      ...base,
      event: 'recovery-code-used',
      recoveryCodesLeft: 1,
    });
    const many = await renderTemplate('account.two-factor-notice', {
      ...base,
      event: 'recovery-code-used',
      recoveryCodesLeft: 4,
    });

    expect(one.subject).toBe('A recovery code was used to sign in');
    expect(one.text).toContain('1 recovery code is left');
    expect(many.text).toContain('4 recovery codes are left');
  });

  it('refuses a recovery-code notice without the count', async () => {
    await expect(
      renderTemplate('account.two-factor-notice', { ...base, event: 'recovery-code-used' }),
    ).rejects.toThrow();
  });

  it('is an ACCOUNT email, so suppression never blocks it', () => {
    expect(registry['account.two-factor-notice'].category).toBe('ACCOUNT');
  });
});
