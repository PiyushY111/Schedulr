import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { testEnv } from '../../__tests__/helpers';
import { clearSessionCookie, isSecureCookieEnv, setSessionCookie } from '../cookies';

function cookieApp(env = testEnv()) {
  const app = express();
  app.post('/set', (_req, res) => {
    setSessionCookie(res, env, 'the-token');
    res.end();
  });
  app.post('/clear', (_req, res) => {
    clearSessionCookie(res, env);
    res.end();
  });
  return app;
}

describe('setSessionCookie', () => {
  it('is HttpOnly, SameSite=Lax, Path=/, host-only, with Max-Age = SESSION_ABSOLUTE_DAYS', async () => {
    const res = await request(cookieApp(testEnv({ SESSION_ABSOLUTE_DAYS: '30' }))).post('/set');

    const cookie = String(res.headers['set-cookie']);
    expect(cookie).toMatch(/^sid=the-token;/);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).toContain('Path=/');
    expect(cookie).toContain(`Max-Age=${String(30 * 86_400)}`);
    expect(cookie).not.toContain('Domain');
    expect(cookie).not.toContain('Secure');
  });

  it('is Secure for a __Host- cookie name', async () => {
    const res = await request(cookieApp(testEnv({ SESSION_COOKIE_NAME: '__Host-sid' }))).post(
      '/set',
    );

    expect(String(res.headers['set-cookie'])).toMatch(/^__Host-sid=the-token;.*Secure/);
  });
});

describe('clearSessionCookie', () => {
  it('expires the cookie with the same attributes', async () => {
    const res = await request(cookieApp()).post('/clear');

    const cookie = String(res.headers['set-cookie']);
    expect(cookie).toMatch(/^sid=;/);
    expect(cookie).toContain('Expires=Thu, 01 Jan 1970');
    expect(cookie).toContain('HttpOnly');
  });
});

describe('isSecureCookieEnv', () => {
  it('is true in production and for __Host- names, false for plain dev', () => {
    expect(isSecureCookieEnv({ NODE_ENV: 'production', SESSION_COOKIE_NAME: 'x' })).toBe(true);
    expect(isSecureCookieEnv({ NODE_ENV: 'development', SESSION_COOKIE_NAME: '__Host-x' })).toBe(
      true,
    );
    expect(isSecureCookieEnv({ NODE_ENV: 'development', SESSION_COOKIE_NAME: 'sid' })).toBe(false);
  });
});
