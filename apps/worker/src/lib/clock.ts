/** The only place the worker reads the wall clock; everything else takes `clock` from its deps. */
export interface Clock {
  now: () => number;
}

export const systemClock: Clock = { now: () => Date.now() };

/** For tests: a clock stopped at `ms`. */
export const fixedClock = (ms: number): Clock => ({ now: () => ms });
