import { describe, expect, it } from 'vitest';

import {
  preferencesUpdateSchema,
  profileUpdateSchema,
  publicProfileSchema,
  usernameIssue,
} from '../profile';
import { normaliseUsername, usernameSchema } from '../username';

describe('usernameSchema table', () => {
  it.each([
    ['ab', false],
    ['abc', true],
    ['a-b-c', true],
    ['-abc', false],
    ['ab--c', false],
    ['admin', false],
    ['x'.repeat(31), false],
  ])('%j → %s', (username, valid) => {
    expect(usernameSchema.safeParse(username).success).toBe(valid);
  });

  it('normalises ABC to abc', () => {
    expect(usernameSchema.parse('ABC')).toBe('abc');
    expect(normaliseUsername('  Jane-Doe ')).toBe('jane-doe');
  });
});

describe('usernameIssue', () => {
  it.each([
    ['abc', undefined],
    ['ab', 'length'],
    ['x'.repeat(31), 'length'],
    ['a--b', 'format'],
    ['a_b', 'format'],
    ['admin', 'reserved'],
    ['ADMIN', 'reserved'],
  ])('%j → %s', (username, reason) => {
    expect(usernameIssue(username)).toBe(reason);
  });
});

describe('profileUpdateSchema', () => {
  it('accepts any subset and normalises', () => {
    expect(profileUpdateSchema.parse({ username: ' Jane ', name: ' Jane D ' })).toEqual({
      username: 'jane',
      name: 'Jane D',
    });
  });

  it('turns an empty bio into null (cleared) and keeps newlines', () => {
    expect(profileUpdateSchema.parse({ bio: '   ' })).toEqual({ bio: null });
    expect(profileUpdateSchema.parse({ bio: 'Line 1\nLine 2' })).toEqual({ bio: 'Line 1\nLine 2' });
  });

  it.each([
    ['nothing to update', {}],
    ['a 501-char bio', { bio: 'b'.repeat(501) }],
    ['control chars in the bio', { bio: 'hi\u0000there' }],
    ['a bidi override in the bio', { bio: 'x‮y' }],
    ['an empty name', { name: '' }],
    ['a reserved username', { username: 'settings' }],
    ['unknown keys', { email: 'x@y.z' }],
  ])('rejects %s', (_label, body) => {
    expect(profileUpdateSchema.safeParse(body).success).toBe(false);
  });
});

describe('preferencesUpdateSchema', () => {
  it('accepts valid preferences', () => {
    const prefs = {
      timeZone: 'Asia/Kolkata',
      locale: 'en',
      weekStart: 'SUNDAY',
      timeFormat: 'H12',
    };

    expect(preferencesUpdateSchema.parse(prefs)).toEqual(prefs);
  });

  it.each([
    [{}],
    [{ timeZone: 'Mars/Base' }],
    [{ locale: 'hi' }],
    [{ weekStart: 'FRIDAY' }],
    [{ timeFormat: '24h' }],
  ])('rejects %j', (body) => {
    expect(preferencesUpdateSchema.safeParse(body).success).toBe(false);
  });
});

describe('publicProfileSchema', () => {
  it('has exactly the public fields', () => {
    expect(Object.keys(publicProfileSchema.shape).sort()).toEqual(
      ['avatarUrl', 'bio', 'name', 'timeZone', 'username'].sort(),
    );
  });
});
