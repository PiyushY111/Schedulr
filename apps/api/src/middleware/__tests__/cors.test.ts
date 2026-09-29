import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { appWith } from '../../__tests__/helpers';

describe('cors', () => {
  it('allows a listed origin with credentials', async () => {
    const res = await request(appWith()).get('/health').set('origin', 'http://localhost:5173');

    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(res.headers['access-control-allow-credentials']).toBe('true');
  });

  it('lets the web app read the re-issued CSRF token and Retry-After', async () => {
    const res = await request(appWith()).get('/health').set('origin', 'http://localhost:5173');

    expect(res.headers['access-control-expose-headers']).toBe('X-CSRF-Token,Retry-After');
  });

  it('sends no CORS headers for an unlisted origin', async () => {
    const res = await request(appWith()).get('/health').set('origin', 'https://evil.example');

    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('answers a preflight for a listed origin', async () => {
    const res = await request(appWith())
      .options('/api/v1/meta')
      .set('origin', 'http://localhost:5173')
      .set('access-control-request-method', 'POST');

    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:5173');
  });
});
