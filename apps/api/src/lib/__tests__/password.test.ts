import { performance } from 'node:perf_hooks';

import argon2 from 'argon2';
import { describe, expect, it, vi } from 'vitest';

import { createPasswordHasher } from '../password';

// Low cost keeps the suite fast; the parameters are what is under test, not the cost.
const MEMORY_KIB = 4_096;
const hasher = createPasswordHasher({ memoryKib: MEMORY_KIB });

const TIMING_SAMPLES = 9;

async function timeMs(run: () => Promise<unknown>): Promise<number> {
  const start = performance.now();
  await run();
  return performance.now() - start;
}

const median = (values: number[]) =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

/** Interleaves the two measurements so background load affects both equally. */
async function medianPairMs(a: () => Promise<unknown>, b: () => Promise<unknown>) {
  const timingsA: number[] = [];
  const timingsB: number[] = [];
  for (let i = 0; i < TIMING_SAMPLES; i += 1) {
    timingsA.push(await timeMs(a));
    timingsB.push(await timeMs(b));
  }
  return [median(timingsA), median(timingsB)] as const;
}

describe('createPasswordHasher', () => {
  it('hashes with argon2id and the configured parameters', async () => {
    const hash = await hasher.hash('correct horse battery');

    expect(hash).toMatch(/^\$argon2id\$v=19\$m=4096,p=1,t=2\$/);
  });

  it('verifies the right password and rejects a wrong one', async () => {
    const hash = await hasher.hash('correct horse battery');

    expect(await hasher.verify(hash, 'correct horse battery')).toBe(true);
    expect(await hasher.verify(hash, 'correct horse battery!')).toBe(false);
  });

  it('salts every hash', async () => {
    expect(await hasher.hash('same password')).not.toBe(await hasher.hash('same password'));
  });

  it('returns false for a null hash (unknown email / Google-only account)', async () => {
    expect(await hasher.verify(null, 'anything at all')).toBe(false);
  });

  it('spends comparable time on a null hash as on a real verify (±50%)', async () => {
    // Production cost, so hashing time dominates scheduling noise.
    const realistic = createPasswordHasher({ memoryKib: 19_456 });
    const hash = await realistic.hash('correct horse battery');
    await realistic.verify(null, 'warm up the dummy hash');

    const [real, dummy] = await medianPairMs(
      () => realistic.verify(hash, 'wrong password here'),
      () => realistic.verify(null, 'wrong password here'),
    );

    expect(dummy).toBeGreaterThan(real * 0.5);
    expect(dummy).toBeLessThan(real * 1.5);
  });

  it('makes the dummy hash up front, so the first unknown-email login is not slower', async () => {
    const fresh = createPasswordHasher({ memoryKib: MEMORY_KIB });
    const hash = await fresh.hash('correct horse battery');

    // The dummy hash is already being built; after it settles, verify(null) costs one verify.
    await fresh.ready;
    const [real, dummy] = await medianPairMs(
      () => fresh.verify(hash, 'wrong password here'),
      () => fresh.verify(null, 'wrong password here'),
    );

    expect(dummy).toBeLessThan(real * 1.5 + 5);
  });

  it('rebuilds the dummy hash if building it failed, instead of caching the failure', async () => {
    vi.spyOn(argon2, 'hash').mockRejectedValueOnce(new Error('out of memory'));
    const fresh = createPasswordHasher({ memoryKib: MEMORY_KIB });

    await expect(fresh.ready).resolves.toBeUndefined();
    expect(await fresh.verify(null, 'anything at all')).toBe(false);
  });

  it('flags hashes made with different parameters for rehash', async () => {
    const current = await hasher.hash('correct horse battery');
    const weaker = await createPasswordHasher({ memoryKib: 2_048 }).hash('correct horse battery');

    expect(hasher.needsRehash(current)).toBe(false);
    expect(hasher.needsRehash(weaker)).toBe(true);
  });
});
