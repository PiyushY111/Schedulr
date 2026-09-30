import { Router } from 'express';
import { describe, expect, it } from 'vitest';

import { listRoutes, mount } from '../route-table';

describe('listRoutes', () => {
  it('lists direct and mounted routes with full paths', () => {
    const child = Router();
    child.get('/me', () => undefined);
    child.post('/login', () => undefined);
    const root = Router();
    root.get('/ping', () => undefined);
    mount(root, '/auth', child);
    mount(
      root,
      '/',
      Router().get('/meta', () => undefined),
    );

    expect(listRoutes(root)).toEqual([
      { method: 'GET', path: '/ping' },
      { method: 'GET', path: '/auth/me' },
      { method: 'POST', path: '/auth/login' },
      { method: 'GET', path: '/meta' },
    ]);
  });

  it('refuses a nested router attached without mount()', () => {
    const root = Router();
    root.use(
      '/hidden',
      Router().get('/x', () => undefined),
    );

    expect(() => listRoutes(root)).toThrow(/mount\(\)/);
  });
});
