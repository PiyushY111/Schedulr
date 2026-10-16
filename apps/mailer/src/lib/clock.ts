/** The only place the mailer reads the wall clock; everything else takes `clock` from its deps. */
export interface Clock {
  now: () => number;
}

export const systemClock: Clock = { now: () => Date.now() };
