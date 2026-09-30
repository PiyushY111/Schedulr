/** The only place the web app reads the wall clock (lint-enforced); tests mock this module. */
export const now = (): number => Date.now();
