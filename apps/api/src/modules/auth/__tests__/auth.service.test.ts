import { describe, expect, it } from 'vitest';

import { silentLogger } from '../../../__tests__/helpers';
import { createPasswordHasher } from '../../../lib/password';
import type { SessionService } from '../../sessions/session.service';
import { createAuthService } from '../auth.service';
import type { Lockout } from '../lockout';
import { UniqueViolationError } from '../user.repository';
import type { UserRepository } from '../user.repository';

const input = {
  email: 'jane@example.com',
  password: 'violet-teapot-orbit-42',
  name: 'Jane',
  username: 'jane',
  timeZone: 'UTC',
};
const context = { previousToken: undefined, meta: {} };

function serviceWhereCreateThrows(error: Error, { ownerAppears = false } = {}) {
  let checks = 0;
  const users = {
    // First check (fast path) sees no owner; a racing signup may create one before the insert.
    ownerExists: () => Promise.resolve(checks++ > 0 && ownerAppears),
    createOwner: () => Promise.reject(error),
  } as unknown as UserRepository;
  return createAuthService({
    users,
    sessions: {} as SessionService,
    hasher: createPasswordHasher({ memoryKib: 1_024 }),
    lockout: {} as Lockout,
    logger: silentLogger,
    googleEnabled: false,
  });
}

describe('signup conflict mapping', () => {
  it.each([
    ['owner', 'OWNER_EXISTS'],
    ['email', 'OWNER_EXISTS'],
    ['username', 'USERNAME_TAKEN'],
    ['unknown', 'OWNER_EXISTS'],
  ] as const)('maps a %s unique violation to 409 %s', async (target, code) => {
    const service = serviceWhereCreateThrows(new UniqueViolationError(target));

    await expect(service.signup(input, context)).rejects.toMatchObject({ status: 409, code });
  });

  it('reports OWNER_EXISTS when a racing signup won, whichever index Postgres names', async () => {
    const service = serviceWhereCreateThrows(new UniqueViolationError('username'), {
      ownerAppears: true,
    });

    await expect(service.signup(input, context)).rejects.toMatchObject({ code: 'OWNER_EXISTS' });
  });

  it('rethrows anything that is not a unique violation', async () => {
    const boom = new Error('database down');

    await expect(serviceWhereCreateThrows(boom).signup(input, context)).rejects.toBe(boom);
  });
});

describe('login rehash', () => {
  const owner = {
    id: 'u1',
    email: 'jane@example.com',
    passwordHash: '',
    role: 'OWNER',
  };

  async function loginWith(updatePasswordHash: UserRepository['updatePasswordHash']) {
    const weak = createPasswordHasher({ memoryKib: 1_024 });
    const strong = createPasswordHasher({ memoryKib: 2_048 });
    const users = {
      findByEmail: async () => ({ ...owner, passwordHash: await weak.hash(input.password) }),
      updatePasswordHash,
    } as unknown as UserRepository;
    const calls: string[] = [];
    const service = createAuthService({
      users,
      sessions: {
        rotate: () => Promise.resolve({ token: 't', auth: {}, expiresAt: new Date() }),
      } as unknown as SessionService,
      hasher: strong,
      lockout: {
        reserve: () => Promise.resolve(0),
        recordFailure: () => Promise.resolve(),
        reset: () => Promise.resolve(),
      },
      logger: silentLogger,
      googleEnabled: false,
    });
    const signedIn = await service.login({ email: owner.email, password: input.password }, context);
    return { signedIn, calls };
  }

  it('upgrades the hash only if it is still the one that was verified', async () => {
    const seen: string[] = [];

    await loginWith((_id, next, expected) => {
      seen.push(expected, next);
      return Promise.resolve();
    });

    expect(seen[0]).toContain('m=1024');
    expect(seen[1]).toContain('m=2048');
  });

  it('still logs in when the rehash fails (best effort)', async () => {
    const { signedIn } = await loginWith(() => Promise.reject(new Error('db hiccup')));

    expect(signedIn.user.id).toBe('u1');
  });
});
