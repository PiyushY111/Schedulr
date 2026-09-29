import { describe, expect, it } from 'vitest';

import { AUTH_TOKEN_TTL_MINUTES } from '../auth-tokens';

describe('AUTH_TOKEN_TTL_MINUTES', () => {
  it('matches the Phase 2 token lifecycle (24 h verify / change, 30 min reset)', () => {
    expect(AUTH_TOKEN_TTL_MINUTES).toEqual({
      EMAIL_VERIFY: 1_440,
      PASSWORD_RESET: 30,
      EMAIL_CHANGE: 1_440,
    });
  });
});
