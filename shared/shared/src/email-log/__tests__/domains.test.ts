import { describe, expect, it } from 'vitest';

import { mtaStsUpdateSchema } from '../domains';

describe('mtaStsUpdateSchema (Phase 10 M9)', () => {
  it('takes a mode and MX host patterns, lower-cased', () => {
    expect(
      mtaStsUpdateSchema.parse({
        mode: 'enforce',
        mx: ['ASPMX.L.Google.com', '*.aspmx.l.google.com'],
      }),
    ).toEqual({ mode: 'enforce', mx: ['aspmx.l.google.com', '*.aspmx.l.google.com'] });
  });

  it('refuses an unknown mode, no MX, a bare wildcard or a URL', () => {
    for (const body of [
      { mode: 'strict', mx: ['mx.example.com'] },
      { mode: 'testing', mx: [] },
      { mode: 'testing', mx: ['*'] },
      { mode: 'testing', mx: ['https://mx.example.com'] },
      { mode: 'testing', mx: ['mx.example.com'], extra: true },
    ]) {
      expect(mtaStsUpdateSchema.safeParse(body).success).toBe(false);
    }
  });
});
