import { readFileSync } from 'node:fs';

/** A recorded/hand-written Google payload from `../__fixtures__`. */
export function fixture<T = unknown>(name: string): T {
  return JSON.parse(readFileSync(new URL(`../__fixtures__/${name}.json`, import.meta.url), 'utf8')) as T;
}
