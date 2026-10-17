import { expect } from '@playwright/test';
import type { APIRequestContext, APIResponse, BrowserContext, Page } from '@playwright/test';

import { API_URL } from '../env.ts';

type Cookies = Awaited<ReturnType<BrowserContext['cookies']>>;

/**
 * Sessions from earlier sign-ins in this worker, by email. The API allows 10 logins per IP per
 * 15 minutes, and the suite signs in more often than that, so later tests reuse the session.
 */
const sessions = new Map<string, Cookies>();

async function resumeSession(page: Page, email: string): Promise<boolean> {
  const cookies = sessions.get(email);
  if (cookies === undefined) return false;
  await page.context().addCookies(cookies);
  const me = await page.request.get(`${API_URL}/api/v1/auth/me`);
  if (!me.ok()) {
    sessions.delete(email);
    return false;
  }
  await page.goto('/app');
  await expect(page).toHaveURL(/\/app/);
  return true;
}

/** Signs in through the login form once, then reuses that session. */
export async function signIn(page: Page, email: string, password: string) {
  if (await resumeSession(page, email)) return;
  await page.goto('/auth/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/app/);
  sessions.set(email, await page.context().cookies());
}

/** An unsafe API call as the signed-in owner (session cookie plus a CSRF token). */
export async function ownerPost(
  request: APIRequestContext,
  path: string,
  data: object,
): Promise<APIResponse> {
  const csrf = await request.get(`${API_URL}/api/v1/auth/csrf`);
  const token = ((await csrf.json()) as { data: { token: string } }).data.token;
  return request.post(`${API_URL}/api/v1${path}`, {
    data,
    headers: { 'X-CSRF-Token': token },
  });
}

/** A read as the signed-in owner; returns the envelope's `data`. */
export async function ownerGet<T>(request: APIRequestContext, path: string): Promise<T> {
  const res = await request.get(`${API_URL}/api/v1${path}`);
  expect(res.status()).toBe(200);
  return ((await res.json()) as { data: T }).data;
}
