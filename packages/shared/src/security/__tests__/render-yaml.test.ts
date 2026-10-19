import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { buildStaticWebCsp, directivesOf } from '../csp';

/**
 * The Render static sites serve literal header rules (render.yaml); they must match the
 * builders. Phase 12 M4: framing is the whole security boundary of embeds, so each route class is
 * checked here — the main site is never framable; the embed site is, and serves `/embed/*` only.
 */
const RENDER_YAML = readFileSync(new URL('../../../../../render.yaml', import.meta.url), 'utf8');

/** One service's block of render.yaml, by name. */
function service(name: string): string {
  const start = RENDER_YAML.indexOf(`    name: ${name}\n`);
  if (start === -1) throw new Error(`No service ${name} in render.yaml`);
  const next = RENDER_YAML.indexOf('\n  - type:', start);
  return RENDER_YAML.slice(start, next === -1 ? undefined : next);
}

/** Phase 12 M5: the owner app frames the embed site for the Share & embed panel's preview. */
const EMBED_SITE = 'https://embed.schedulr.piyushydv.com';

const header = (block: string, name: string) =>
  new RegExp(`name: ${name}\\s+value: "?([^"\\n]+)"?`).exec(block)?.[1];

describe('render.yaml', () => {
  it('the main site serves exactly the static web CSP, unframable, with X-Frame-Options', () => {
    const web = service('scheduler-web');
    const csp = header(web, 'Content-Security-Policy') ?? '';

    expect(csp).toBe(buildStaticWebCsp({ frameOrigins: [EMBED_SITE] }));
    expect(directivesOf(csp).get('frame-ancestors')).toEqual(["'none'"]);
    expect(header(web, 'X-Frame-Options')).toBe('DENY');
  });

  it('the embed site serves the framable policy and no X-Frame-Options', () => {
    const embed = service('scheduler-embed');
    const csp = header(embed, 'Content-Security-Policy') ?? '';

    expect(csp).toBe(buildStaticWebCsp({ allowFraming: true }));
    expect(directivesOf(csp).get('frame-ancestors')).toEqual(['https:']);
    expect(embed).not.toContain('X-Frame-Options');
  });

  it('the embed site serves only /embed/* (and the API); every other path goes to the main site', () => {
    const routes = [
      ...service('scheduler-embed').matchAll(/- type: (\w+)\s+source: (\S+)\s+destination: (\S+)/g),
    ].map(([, type, source, destination]) => [type, source, destination]);

    expect(routes).toEqual([
      ['rewrite', '/api/*', 'https://scheduler-api-3a1p.onrender.com/api/*'],
      ['rewrite', '/embed/*', '/index.html'],
      ['redirect', '/*', 'https://schedulr.piyushydv.com/*'],
    ]);
  });
});
