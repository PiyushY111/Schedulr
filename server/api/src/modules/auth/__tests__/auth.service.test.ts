import { describe, expect, it, vi } from 'vitest';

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

describe('reauthenticate (Phase 8 M3)', () => {
  const auth = { userId: 'u1', sessionId: 's-old', role: 'OWNER' as const, authenticatedAt: 0 };
  const reauthContext = { previousToken: 'old-cookie', meta: { ip: '203.0.113.9' } };

  async function setup({ passwordless = false, lockedForSec = 0 } = {}) {
    const hasher = createPasswordHasher({ memoryKib: 1_024 });
    const owner = {
      id: 'u1',
      email: 'jane@example.com',
      role: 'OWNER',
      passwordHash: passwordless ? null : await hasher.hash(input.password),
    };
    const lockout = {
      reserve: vi.fn(() => Promise.resolve(lockedForSec)),
      recordFailure: vi.fn(() => Promise.resolve()),
      reset: vi.fn(() => Promise.resolve()),
    };
    const rotate = vi.fn(() =>
      Promise.resolve({
        token: 'new',
        auth: { ...auth, sessionId: 's-new' },
        expiresAt: new Date(),
      }),
    );
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const service = createAuthService({
      users: {
        findById: () => Promise.resolve(owner),
        findByEmail: () => Promise.resolve(owner),
        updatePasswordHash: () => Promise.resolve(),
      } as unknown as UserRepository,
      sessions: { rotate } as unknown as SessionService,
      hasher,
      lockout,
      logger: logger as unknown as typeof silentLogger,
      googleEnabled: false,
    });
    return { service, lockout, rotate, logger };
  }

  it('rotates the session (old cookie revoked) on the right password', async () => {
    const { service, rotate, logger } = await setup();

    const signedIn = await service.reauthenticate(auth, input.password, reauthContext);

    expect(rotate).toHaveBeenCalledWith('old-cookie', 'u1', { ip: '203.0.113.9' });
    expect(signedIn.session.auth.sessionId).toBe('s-new');
    expect(logger.info).toHaveBeenCalledWith(
      {
        event: 'auth.reauth.success',
        userId: 'u1',
        ipHash: expect.stringMatching(/^[0-9a-f]{16}$/),
      },
      expect.any(String),
    );
  });

  it('answers 401 and counts toward the lockout on a wrong password', async () => {
    const { service, lockout, rotate, logger } = await setup();

    await expect(
      service.reauthenticate(auth, 'wrong-password', reauthContext),
    ).rejects.toMatchObject({ status: 401, code: 'INVALID_CREDENTIALS' });
    expect(lockout.recordFailure).toHaveBeenCalled();
    expect(rotate).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'auth.reauth.failure', userId: 'u1' }),
      expect.any(String),
    );
  });

  it('shares the login lockout (locked → 429 ACCOUNT_LOCKED)', async () => {
    const { service } = await setup({ lockedForSec: 300 });

    await expect(service.reauthenticate(auth, input.password, reauthContext)).rejects.toMatchObject(
      {
        status: 429,
        code: 'ACCOUNT_LOCKED',
      },
    );
  });

  it('tells a Google-only owner to confirm with Google instead', async () => {
    const { service } = await setup({ passwordless: true });

    await expect(service.reauthenticate(auth, 'anything', reauthContext)).rejects.toMatchObject({
      status: 400,
      code: 'PASSWORD_REQUIRED',
    });
  });

  it('never logs the raw IP', async () => {
    const { service, logger } = await setup();

    await service.reauthenticate(auth, input.password, reauthContext);

    expect(JSON.stringify(logger.info.mock.calls)).not.toContain('203.0.113.9');
  });
});
