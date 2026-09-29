import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { appWith } from '../../__tests__/helpers';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('requestId', () => {
  it('generates a UUID when the client sends none', async () => {
    const res = await request(appWith()).get('/health');

    expect(res.headers['x-request-id']).toMatch(UUID);
  });

  it('echoes a well-formed inbound id', async () => {
    const res = await request(appWith()).get('/health').set('x-request-id', 'edge-abc_123');

    expect(res.headers['x-request-id']).toBe('edge-abc_123');
  });

  it.each(['has spaces', 'x'.repeat(65), 'semi;colon', ''])(
    'replaces a malformed inbound id %j',
    async (id) => {
      const res = await request(appWith()).get('/health').set('x-request-id', id);

      expect(res.headers['x-request-id']).toMatch(UUID);
    },
  );
});
