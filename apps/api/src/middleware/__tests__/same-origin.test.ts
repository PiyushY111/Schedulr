import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { silentLogger } from '../../__tests__/helpers';
import { errorHandler } from '../error-handler';
import { requireSameOrigin } from '../same-origin';

function app() {
  const server = express();
  server.use(requireSameOrigin(['http://localhost:3100', 'http://localhost:5173']));
  server.all('/x', (_req, res) => res.json({ ok: true }));
  server.use(errorHandler(silentLogger));
  return server;
}

describe('requireSameOrigin', () => {
  it('lets safe methods through from anywhere', async () => {
    await request(app()).get('/x').set('Origin', 'https://evil.example').expect(200);
  });

  it.each(['http://localhost:3100', 'http://localhost:5173'])('allows POST from %s', async (o) => {
    await request(app()).post('/x').set('Origin', o).expect(200);
  });

  it('falls back to the Referer origin', async () => {
    await request(app()).put('/x').set('Referer', 'http://localhost:3100/admin/queues').expect(200);
  });

  it.each([
    ['a foreign Origin', { Origin: 'https://evil.example' }],
    ['a foreign Referer', { Referer: 'https://evil.example/page' }],
    ['a malformed Referer', { Referer: 'not a url' }],
    ['neither header', {}],
  ])('rejects an unsafe request with %s → 403 CSRF_INVALID', async (_label, headers) => {
    const res = await request(app()).delete('/x').set(headers);

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('CSRF_INVALID');
  });
});
