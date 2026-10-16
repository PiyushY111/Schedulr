import type { CheckResult } from '../domain/dns-check';

/**
 * Phase 10 M9: DKIM key rotation without a failed signature.
 *
 * PENDING_DNS (new key generated, owner publishes its TXT) → ACTIVE once ≥ 2 resolvers serve the
 * exact key; in the same transaction the old key goes RETIRING, still published so mail signed with
 * it in the last minutes keeps verifying → RETIRED after 7 days, private key wiped. Pure: the mailer
 * runs the steps.
 */
export type DkimKeyStatus = 'PENDING_DNS' | 'ACTIVE' | 'RETIRING' | 'RETIRED';

export interface RotationKey {
  id: string;
  selector: string;
  status: DkimKeyStatus;
  /** Epoch ms; RETIRING keys only. */
  retireAfter: number | null;
}

export type RotationStep =
  | { kind: 'activate'; keyId: string; retiring: string[]; retireAfter: number }
  | { kind: 'retire'; keyId: string };

export const RETIRE_AFTER_MS = 7 * 86_400_000;
/** Different resolvers can serve different (cached) answers: wait until two agree. */
export const MIN_VERIFYING_RESOLVERS = 2;

const SUFFIXES = 'bcdefghijklmnopqrstuvwxyz';

/** `s<yyyymm>` in UTC, then `s<yyyymm>b`, `…c` when a selector is taken. */
export function nextSelector(taken: readonly string[], now: number): string {
  const month = new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    timeZone: 'UTC',
  })
    .format(now)
    .replace('-', '');
  const base = `s${month}`;
  if (!taken.includes(base)) return base;
  for (const suffix of SUFFIXES) {
    if (!taken.includes(`${base}${suffix}`)) return `${base}${suffix}`;
  }
  throw new Error(`No free DKIM selector left for ${base}`);
}

export function startRotationCheck(
  keys: readonly RotationKey[],
): { ok: true } | { ok: false; reason: 'rotation_in_progress' | 'no_active_key' } {
  if (keys.some((key) => key.status === 'PENDING_DNS')) {
    return { ok: false, reason: 'rotation_in_progress' };
  }
  if (!keys.some((key) => key.status === 'ACTIVE')) return { ok: false, reason: 'no_active_key' };
  return { ok: true };
}

/** One `checkDkim` result per resolver: all must pass, and there must be at least two. */
export const verifiedEverywhere = (perResolver: readonly CheckResult[]): boolean =>
  perResolver.length >= MIN_VERIFYING_RESOLVERS &&
  perResolver.every((result) => result.status === 'pass');

export function planRotation({
  keys,
  verified,
  now,
}: {
  keys: readonly RotationKey[];
  /** PENDING_DNS key ids whose record is live everywhere (`verifiedEverywhere`). */
  verified: ReadonlySet<string>;
  now: number;
}): RotationStep[] {
  const steps: RotationStep[] = keys
    .filter(
      (key) => key.status === 'RETIRING' && key.retireAfter !== null && key.retireAfter <= now,
    )
    .map((key) => ({ kind: 'retire', keyId: key.id }));
  const ready = keys.find((key) => key.status === 'PENDING_DNS' && verified.has(key.id));
  if (ready !== undefined) {
    steps.push({
      kind: 'activate',
      keyId: ready.id,
      retiring: keys.filter((key) => key.status === 'ACTIVE').map((key) => key.id),
      retireAfter: now + RETIRE_AFTER_MS,
    });
  }
  return steps;
}

export const canCancelRotation = (key: RotationKey): boolean => key.status === 'PENDING_DNS';
