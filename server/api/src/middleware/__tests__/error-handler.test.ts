import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { ErrorCode } from '@scheduler/shared';

import { appThrowing } from '../../__tests__/helpers';
import { AppError, ConflictError, NotFoundError, ServiceUnavailableError } from '../../lib/errors';

describe('errorHandler', () => {
  it('renders an AppError as the failure envelope with the request id', async () => {
    const app = appThrowing(() => {
      throw new NotFoundError('Booking not found');
    });

    const res = await request(app).get('/boom');

    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      success: false,
      error: {
        code: 'NOT_FOUND',
        message: 'Booking not found',
        requestId: res.headers['x-request-id'],
      },
    });
  });

  it('sends the response headers an AppError carries (e.g. Retry-After)', async () => {
    const app = appThrowing(() => {
      throw new AppError(ErrorCode.ACCOUNT_LOCKED, 429, 'Locked', {
        headers: { 'Retry-After': '120' },
      });
    });

    const res = await request(app).get('/boom');

    expect(res.status).toBe(429);
    expect(res.headers['retry-after']).toBe('120');
  });

  it('includes details for client errors', async () => {
    const app = appThrowing(() => {
      throw new ConflictError('Slug taken', { details: { field: 'slug' } });
    });

    const res = await request(app).get('/boom');

    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ code: 'CONFLICT', details: { field: 'slug' } });
  });

  it('maps a ZodError to 400 VALIDATION_FAILED with field errors', async () => {
    const app = appThrowing(() => {
      z.object({ email: z.email() }).parse({ email: 'nope' });
    });

    const res = await request(app).get('/boom');

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
    expect(res.body.error.details.fieldErrors.email).toBeDefined();
  });

  it('maps malformed JSON to 400', async () => {
    const app = appThrowing((_req, res) => res.json({}));

    const res = await request(app)
      .post('/boom')
      .set('content-type', 'application/json')
      .send('{"a":');

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });

  it('maps an oversized body to 413', async () => {
    const app = appThrowing((_req, res) => res.json({}));

    const res = await request(app)
      .post('/boom')
      .set('content-type', 'application/json')
      .send(JSON.stringify({ blob: 'x'.repeat(200 * 1024) }));

    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });

  it('hides unknown errors behind a generic 500', async () => {
    const app = appThrowing(() => {
      throw new Error('db password leaked: hunter2');
    });

    const res = await request(app).get('/boom');

    expect(res.status).toBe(500);
    expect(res.body.error).toEqual({
      code: 'INTERNAL',
      message: 'Something went wrong',
      requestId: res.headers['x-request-id'],
    });
    expect(JSON.stringify(res.body)).not.toContain('hunter2');
  });

  it('hides the message and details of a 5xx AppError unless it opts in', async () => {
    const hidden = appThrowing(() => {
      throw new ServiceUnavailableError('pool exhausted at 10.0.0.5', {
        details: { host: '10.0.0.5' },
      });
    });
    const shown = appThrowing(() => {
      throw new ServiceUnavailableError('Not ready', { details: { db: 'fail' }, expose: true });
    });

    const hiddenRes = await request(hidden).get('/boom');
    const shownRes = await request(shown).get('/boom');

    expect(hiddenRes.status).toBe(503);
    expect(hiddenRes.body.error).toEqual({
      code: 'SERVICE_UNAVAILABLE',
      message: 'Something went wrong',
      requestId: hiddenRes.headers['x-request-id'],
    });
    expect(shownRes.body.error).toMatchObject({ message: 'Not ready', details: { db: 'fail' } });
  });

  it('answers unknown routes with 404 NOT_FOUND', async () => {
    const app = appThrowing(() => undefined);

    const res = await request(app).get('/nowhere');

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });
});
