import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { appWith, testEnv } from './helpers';

describe('createApp', () => {
  it('serves /api/v1/meta under the versioned prefix', async () => {
    const res = await request(appWith()).get('/api/v1/meta');

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ name: 'scheduler-api', env: 'test' });
    expect(res.body.data.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(res.body.data.commit).toBeNull();
  });

  it('reports the deployed commit Render passes in (the deploy workflow waits for it)', async () => {
    const env = testEnv({ RENDER_GIT_COMMIT: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678' });

    const res = await request(appWith({ env })).get('/api/v1/meta');

    expect(res.body.data.commit).toBe('a1b2c3d4e5f60718293a4b5c6d7e8f9012345678');
  });

  it('does not advertise Express and sets security headers', async () => {
    const res = await request(appWith()).get('/health');

    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('mounts Bull Board only when enabled, behind the owner session', async () => {
    const off = await request(appWith()).get('/admin/queues');
    const on = await request(appWith({ env: testEnv({ BULL_BOARD_ENABLED: 'true' }) })).get(
      '/admin/queues',
    );

    expect(off.status).toBe(404);
    expect(on.status).toBe(401);
  });
});
