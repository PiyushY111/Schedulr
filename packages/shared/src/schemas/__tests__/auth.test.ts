import { describe, expect, it } from 'vitest';

import { loginSchema, meSchema, signupSchema } from '../auth';

const validSignup = {
  email: '  Jane@Example.COM ',
  password: 'violet-teapot-orbit-42',
  name: '  Jane Doe ',
  username: 'Jane',
  timeZone: 'Asia/Kolkata',
};

describe('signupSchema', () => {
  it('normalises email, name and username', () => {
    expect(signupSchema.parse(validSignup)).toEqual({
      email: 'jane@example.com',
      password: 'violet-teapot-orbit-42',
      name: 'Jane Doe',
      username: 'jane',
      timeZone: 'Asia/Kolkata',
    });
  });

  it.each(['UTC', 'Asia/Kolkata', 'Asia/Calcutta', 'America/New_York'])(
    'accepts time zone %s (current and legacy IANA names)',
    (timeZone) => {
      expect(signupSchema.parse({ ...validSignup, timeZone }).timeZone).toBe(timeZone);
    },
  );

  it.each([
    ['email', 'not-an-email'],
    ['email', `${'a'.repeat(250)}@x.co`],
    ['password', 'short'],
    ['name', '   '],
    ['name', 'n'.repeat(81)],
    ['username', 'admin'],
    ['timeZone', 'Mars/Olympus'],
    ['timeZone', ''],
    ['timeZone', 'asia/kolkata'],
    ['timeZone', '+05:30'],
    ['name', 'Jane\u0000Doe'],
    ['name', 'Jane\nBcc: x@y.z'],
    ['name', 'evil\u202Egnp.exe'],
  ])('rejects an invalid %s', (field, value) => {
    const result = signupSchema.safeParse({ ...validSignup, [field]: value });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual([field]);
  });

  it('keeps non-Latin and emoji names', () => {
    expect(signupSchema.parse({ ...validSignup, name: 'प्रिया 👩🏽‍💻' }).name).toBe('प्रिया 👩🏽‍💻');
  });

  it('rejects unknown keys', () => {
    expect(signupSchema.safeParse({ ...validSignup, role: 'OWNER' }).success).toBe(false);
  });
});

describe('loginSchema', () => {
  it('normalises the email and keeps the password as typed', () => {
    expect(loginSchema.parse({ email: ' A@B.co ', password: ' pw ' })).toEqual({
      email: 'a@b.co',
      password: ' pw ',
    });
  });

  it.each([
    { email: 'a@b.co', password: '' },
    { email: 'a@b.co', password: 'p'.repeat(129) },
    { email: 'nope', password: 'x' },
  ])('rejects %j', (body) => {
    expect(loginSchema.safeParse(body).success).toBe(false);
  });
});

describe('meSchema', () => {
  it('describes the public shape of the signed-in user', () => {
    const me = {
      id: '0b1c8a1e-3f7e-4c1a-9b7a-2a4f8f7b9c10',
      email: 'jane@example.com',
      emailVerified: false,
      name: 'Jane',
      username: 'jane',
      bio: null,
      avatarUrl: null,
      timeZone: 'UTC',
      locale: 'en',
      weekStart: 'MONDAY',
      timeFormat: 'H24',
      hasPassword: true,
      googleLinked: false,
      twoFactorEnabled: true,
      createdAt: '2026-10-01T09:00:00.000Z',
      isAdmin: false,
      role: 'OWNER',
    };

    expect(meSchema.parse(me)).toEqual(me);
    expect(meSchema.safeParse({ ...me, passwordHash: 'x' }).success).toBe(false);
    // F01: whether 2FA is on, never the secret behind it.
    expect(meSchema.safeParse({ ...me, totpSecretEncrypted: 'v1.x' }).success).toBe(false);
  });
});
