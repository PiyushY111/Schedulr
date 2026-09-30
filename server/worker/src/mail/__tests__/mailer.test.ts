import { describe, expect, it } from 'vitest';

import { createMailer } from '../mailer';

const env = {
  MAIL_FROM: 'Scheduler <no-reply@localhost>',
  SMTP_HOST: 'localhost',
  SMTP_PORT: 1025,
};

describe('createMailer', () => {
  it.each(['development', 'test'] as const)('uses the dev SMTP adapter in %s', (NODE_ENV) => {
    expect(typeof createMailer({ ...env, NODE_ENV }).send).toBe('function');
  });

  it('fails fast in production until a real mailer exists (Phase 7)', () => {
    expect(() => createMailer({ ...env, NODE_ENV: 'production' })).toThrow(/No mailer configured/);
  });
});
