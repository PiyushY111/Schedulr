import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { silentLogger } from '../../__tests__/helpers';
import { errorHandler } from '../error-handler';
import { requestId } from '../request-id';
import { validate } from '../validate';

function appValidating() {
  const app = express();
  app.use(requestId());
  app.use(express.json());
  app.post(
    '/items/:id',
    validate({
      params: z.object({ id: z.uuid() }),
      query: z.object({ limit: z.coerce.number().int().max(50).default(20) }),
      body: z.object({ name: z.string().min(1) }),
    }),
    (req, res) => {
      res.json(req.valid);
    },
  );
  app.use(errorHandler(silentLogger));
  return app;
}

const ID = '4f7e2a2c-6d1b-4e4a-9a3e-0c1b2d3e4f5a';

describe('validate', () => {
  it('lists every issue with its full path (nested fields the flat form loses)', async () => {
    const app = express();
    app.use(requestId());
    app.use(express.json());
    app.put(
      '/nested',
      validate({ body: z.object({ window: z.object({ end: z.string().min(3) }) }) }),
      (_req, res) => {
        res.json({ ok: true });
      },
    );
    app.use(errorHandler(silentLogger));

    const res = await request(app)
      .put('/nested')
      .send({ window: { end: 'x' } });

    expect(res.status).toBe(400);
    expect(res.body.error.details.body.issues).toEqual([
      { path: ['window', 'end'], message: expect.any(String) as string },
    ]);
    expect(res.body.error.details.body.fieldErrors.window).toHaveLength(1);
  });

  it('puts parsed, coerced values on req.valid', async () => {
    const res = await request(appValidating())
      .post(`/items/${ID}?limit=5`)
      .send({ name: 'Intro call' });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      params: { id: ID },
      query: { limit: 5 },
      body: { name: 'Intro call' },
    });
  });

  it('applies defaults', async () => {
    const res = await request(appValidating()).post(`/items/${ID}`).send({ name: 'x' });

    expect(res.body.query).toEqual({ limit: 20 });
  });

  it('rejects invalid input with field errors per location', async () => {
    const res = await request(appValidating())
      .post('/items/not-a-uuid?limit=500')
      .send({ name: '' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
    expect(Object.keys(res.body.error.details).sort()).toEqual(['body', 'params', 'query']);
  });
});
