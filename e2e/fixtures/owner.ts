import { expect } from '@playwright/test';
import type { APIRequestContext, APIResponse, Page } from '@playwright/test';

import { API_URL } from '../env.ts';

export async function signIn(page: Page, email: string, password: string) {
  await page.goto('/auth/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/app/);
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
