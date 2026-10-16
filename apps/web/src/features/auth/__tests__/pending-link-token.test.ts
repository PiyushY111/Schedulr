import { afterEach, describe, expect, it } from 'vitest';

import { clearLinkToken, parkLinkToken, peekLinkToken } from '../pending-link-token.ts';

afterEach(() => {
  clearLinkToken();
});

describe('pending link token', () => {
  it('can be read repeatedly (render may run twice) until cleared', () => {
    parkLinkToken('/app/settings/confirm-email', 'tok');

    expect(peekLinkToken('/app/settings/confirm-email')).toBe('tok');
    expect(peekLinkToken('/app/settings/confirm-email')).toBe('tok');
    clearLinkToken();
    expect(peekLinkToken('/app/settings/confirm-email')).toBeNull();
  });

  it('only belongs to the page it was parked for', () => {
    parkLinkToken('/app/settings/confirm-email', 'tok');

    expect(peekLinkToken('/auth/reset')).toBeNull();
  });

  it('survives corrupt storage', () => {
    sessionStorage.setItem('scheduler:pending-link-token', '{not json');

    expect(peekLinkToken('/x')).toBeNull();
  });
});
