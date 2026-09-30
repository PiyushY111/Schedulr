/** A token that is malformed, tampered with, or bound to other data (AAD). Never says which. */
export class DecryptError extends Error {
  constructor() {
    super('Could not decrypt the token');
    this.name = 'DecryptError';
  }
}

/** A token encrypted with a key version this keyring no longer (or never) had. */
export class UnknownKeyError extends Error {
  constructor(keyId: number) {
    super(`No encryption key with id ${String(keyId)}`);
    this.name = 'UnknownKeyError';
  }
}

export class KeyringError extends Error {
  constructor(problem: string) {
    super(`TOKEN_ENCRYPTION_KEYS: ${problem}`);
    this.name = 'KeyringError';
  }
}
