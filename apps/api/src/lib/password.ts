import { randomBytes } from 'node:crypto';

import argon2 from 'argon2';

/** OWASP Password Storage Cheat Sheet (argon2id): t=2, p=1; memory comes from ARGON2_MEMORY_KIB. */
const TIME_COST = 2;
const PARALLELISM = 1;
const DUMMY_SECRET_BYTES = 32;

export interface PasswordHasherOptions {
  memoryKib: number;
}

export interface PasswordHasher {
  /** Settles once the dummy hash exists (it is built at construction; await at startup if wanted). */
  readonly ready: Promise<void>;
  hash(plain: string): Promise<string>;
  /**
   * `hash` is null for unknown emails and Google-only accounts: verifies against a dummy hash
   * made with the same parameters, so response time does not reveal whether the account exists.
   */
  verify(hash: string | null, plain: string): Promise<boolean>;
  /** True when `hash` was made with other parameters; rehash after a successful login. */
  needsRehash(hash: string): boolean;
}

export function createPasswordHasher({ memoryKib }: PasswordHasherOptions): PasswordHasher {
  const options = {
    type: argon2.argon2id,
    memoryCost: memoryKib,
    timeCost: TIME_COST,
    parallelism: PARALLELISM,
  } as const;
  const hash = (plain: string) => argon2.hash(plain, options);

  // Built eagerly so the first unknown-email login is not slower than later ones; a failure is
  // not cached, the next verify(null) retries.
  const buildDummyHash = () => hash(randomBytes(DUMMY_SECRET_BYTES).toString('base64url'));
  let dummyHash = buildDummyHash();
  const getDummyHash = async () => {
    try {
      return await dummyHash;
    } catch {
      dummyHash = buildDummyHash();
      return dummyHash;
    }
  };

  return {
    ready: getDummyHash().then(() => undefined),
    hash,
    async verify(stored, plain) {
      if (stored === null) {
        await argon2.verify(await getDummyHash(), plain);
        return false;
      }
      return argon2.verify(stored, plain);
    },
    needsRehash: (stored) => argon2.needsRehash(stored, options),
  };
}
