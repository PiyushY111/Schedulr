import { describe, expect, it } from 'vitest';

import { MailerError } from '../port';

describe('MailerError', () => {
  it('carries whether retrying can help, and the cause', () => {
    const cause = new Error('550');
    const error = new MailerError('rejected', { permanent: true, cause });

    expect(error.name).toBe('MailerError');
    expect(error.permanent).toBe(true);
    expect(error.cause).toBe(cause);
  });
});
