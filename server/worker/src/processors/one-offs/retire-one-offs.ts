import type { Clock } from '../../lib/clock';

export interface RetireOneOffsRepository {
  /**
   * Soft-deletes the hidden ONE_OFF event types whose single-use link can no longer book (expired
   * or revoked) and was never used, and that no booking references; returns how many.
   */
  retireUnused: (now: number) => Promise<number>;
}

export interface RetireOneOffsDeps {
  repository: RetireOneOffsRepository;
  clock: Clock;
  logger: { info(obj: object, msg: string): void };
}

/**
 * Phase 11 M3 `maintenance:retire-one-offs` (daily): a one-off meeting's hidden event type lives
 * as long as its link can book. Revoking retires it at once (API); this catches expiry. Used ones
 * are kept: their bookings reference them.
 */
export function createRetireOneOffs({ repository, clock, logger }: RetireOneOffsDeps) {
  return {
    async run() {
      const retired = await repository.retireUnused(clock.now());
      logger.info({ retired }, 'Retired the hidden events of unused one-off meetings');
      return { retired };
    },
  };
}

export type RetireOneOffs = ReturnType<typeof createRetireOneOffs>;
