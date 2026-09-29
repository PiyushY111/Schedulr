import { describe, expect, it, vi } from 'vitest';

import { silentLogger } from '../../../__tests__/helpers';
import type { PasswordHasher } from '../../../lib/password';
import type { SessionService } from '../../sessions/session.service';
import type { VerificationService } from '../../verification/verification.service';
import type { AuthEmails } from '../auth-emails';
import type { Lockout } from '../lockout';
import { createPasswordResetService } from '../password-reset.service';
import type { UserRepository } from '../user.repository';

describe('password reset service', () => {
  it('does not spend an argon2 hash on a token that cannot be used', async () => {
    const hash = vi.fn(() => Promise.resolve('hash'));
    const service = createPasswordResetService({
      users: {} as UserRepository,
      verification: { isUsable: () => Promise.resolve(false) } as unknown as VerificationService,
      sessions: {} as SessionService,
      hasher: { hash } as unknown as PasswordHasher,
      lockout: {} as Lockout,
      emails: {} as AuthEmails,
      logger: silentLogger,
    });

    await expect(
      service.reset(
        { token: 'unknown', password: 'amber-lantern-quartz-77' },
        { previousToken: undefined, meta: {} },
      ),
    ).rejects.toMatchObject({ code: 'TOKEN_INVALID' });
    expect(hash).not.toHaveBeenCalled();
  });
});
