import { describe, expect, it } from 'vitest';

import { providerGroupOf } from '../provider-group';

describe('providerGroupOf (Phase 10 M7)', () => {
  it.each([
    ['sam@gmail.com', 'gmail'],
    ['sam@googlemail.com', 'gmail'],
    ['sam@outlook.com', 'outlook'],
    ['sam@hotmail.com', 'outlook'],
    ['sam@live.com', 'outlook'],
    ['sam@msn.com', 'outlook'],
    ['sam@yahoo.com', 'yahoo'],
    ['sam@aol.com', 'yahoo'],
    ['sam@icloud.com', 'apple'],
    ['sam@me.com', 'apple'],
    ['sam@mac.com', 'apple'],
    ['sam@example.org', 'other'],
  ])('%s → %s by its domain', (address, group) => {
    expect(providerGroupOf(address)).toBe(group);
  });

  it('is case-insensitive', () => {
    expect(providerGroupOf('Sam@GMail.COM')).toBe('gmail');
  });

  it.each([
    ['aspmx.l.google.com', 'gmail'],
    ['alt1.aspmx.l.google.com.', 'gmail'],
    ['acme-com.mail.protection.outlook.com', 'outlook'],
    ['mta5.am0.yahoodns.net', 'yahoo'],
    ['mx01.mail.icloud.com', 'apple'],
    ['mx.acme.example', 'other'],
  ])('a custom domain on MX %s → %s', (mx, group) => {
    expect(providerGroupOf('ceo@acme.example', mx)).toBe(group);
  });

  it('keeps a consumer domain’s group whatever the MX says', () => {
    expect(providerGroupOf('sam@gmail.com', 'mx.relay.example')).toBe('gmail');
  });
});
