import { readFileSync } from 'node:fs';

import type { JsonBodyType } from 'msw';

/** A recorded/hand-written Google payload from `../__fixtures__`. */
export function fixture(name: string): JsonBodyType {
  return JSON.parse(
    readFileSync(new URL(`../__fixtures__/${name}.json`, import.meta.url), 'utf8'),
  ) as JsonBodyType;
}
