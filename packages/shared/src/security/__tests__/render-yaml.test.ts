import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { buildStaticWebCsp } from '../csp';

/** The Render static site serves a literal policy (render.yaml); it must match the builder. */
const RENDER_YAML = new URL('../../../../../render.yaml', import.meta.url);

describe('render.yaml', () => {
  it('serves exactly the static web CSP', () => {
    const yaml = readFileSync(RENDER_YAML, 'utf8');
    const served = /name: Content-Security-Policy\s+value: "([^"]+)"/.exec(yaml)?.[1];

    expect(served).toBe(buildStaticWebCsp());
  });
});
