import express from 'express';
import type { Express } from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { directivesOf } from '@scheduler/shared/security';

import { silentLogger } from '../../__tests__/helpers';
import { errorHandler } from '../error-handler';
import { notFound } from '../not-found';
import { requestId } from '../request-id';
import { BULL_BOARD_CSP, bullBoardHeaders, securityHeaders } from '../security-headers';

function app(): Express {
  const server = express();
  server.use(requestId());
  server.use(securityHeaders());
  server.get('/ok', (_req, res) => {
    res.json({ ok: true });
  });
  server.get('/boom', () => {
    throw new Error('boom');
  });
  server.use('/admin/queues', bullBoardHeaders(), (_req, res) => {
    res.send('<html></html>');
  });
  server.use(notFound);
  server.use(errorHandler(silentLogger));
  return server;
}

describe('securityHeaders', () => {
  it.each([
    ['a route', '/ok', 200],
    ['an unknown path (404)', '/nope', 404],
    ['a crash (500)', '/boom', 500],
  ])('sends the strict API set on %s', async (_label, path, status) => {
    const res = await request(app()).get(path);

    expect(res.status).toBe(status);
    expect(res.headers['content-security-policy']).toBe(
      "default-src 'none'; frame-ancestors 'none'",
    );
    expect(res.headers['strict-transport-security']).toBe('max-age=31536000; includeSubDomains');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['cross-origin-resource-policy']).toBe('same-site');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
});

describe('bullBoardHeaders', () => {
  it('relaxes the policy for the queue dashboard only', async () => {
    const res = await request(app()).get('/admin/queues');
    const directives = directivesOf(String(res.headers['content-security-policy']));

    expect(res.headers['content-security-policy']).toBe(BULL_BOARD_CSP);
    expect(directives.get('script-src')).toEqual(["'self'"]);
    expect(directives.get('frame-ancestors')).toEqual(["'none'"]);
  });

  it('still never allows inline scripts there', () => {
    expect(directivesOf(BULL_BOARD_CSP).get('script-src')).not.toContain("'unsafe-inline'");
  });
});
