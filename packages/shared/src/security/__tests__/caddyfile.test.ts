import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { buildStaticWebCsp, directivesOf } from '../csp';

/**
 * Caddy serves the static sites with literal header rules (infra/aws/Caddyfile); they must match
 * the builders. Phase 12 M4: framing is the whole security boundary of embeds, so each site is
 * checked here — the main site is never framable; the embed site is, and serves `/embed/*` only.
 */
const CADDYFILE = readFileSync(
  new URL('../../../../../infra/aws/Caddyfile', import.meta.url),
  'utf8',
);

/** One site block of the Caddyfile, by address (up to its closing brace at column 0). */
function site(address: string): string {
  const start = CADDYFILE.indexOf(`\n${address} {\n`);
  if (start === -1) throw new Error(`No site ${address} in the Caddyfile`);
  const end = CADDYFILE.indexOf('\n}\n', start);
  return CADDYFILE.slice(start, end === -1 ? undefined : end);
}

const MAIN = 'schedulr.piyushydv.com';
/** Phase 12 M5: the owner app frames the embed site for the Share & embed panel's preview. */
const EMBED = 'embed.schedulr.piyushydv.com';

const header = (block: string, name: string) =>
  new RegExp(`^\\s+${name} "?([^"\\n]+?)"?$`, 'm').exec(block)?.[1];

describe('Caddyfile', () => {
  it('the main site serves exactly the static web CSP, unframable, with X-Frame-Options', () => {
    const web = site(MAIN);
    const csp = header(web, 'Content-Security-Policy') ?? '';

    expect(csp).toBe(buildStaticWebCsp({ frameOrigins: [`https://${EMBED}`] }));
    expect(directivesOf(csp).get('frame-ancestors')).toEqual(["'none'"]);
    expect(header(web, 'X-Frame-Options')).toBe('DENY');
  });

  it('the embed site serves the framable policy and no X-Frame-Options', () => {
    const embed = site(EMBED);
    const csp = header(embed, 'Content-Security-Policy') ?? '';

    expect(csp).toBe(buildStaticWebCsp({ allowFraming: true }));
    expect(directivesOf(csp).get('frame-ancestors')).toEqual(['https:']);
    expect(embed).not.toContain('X-Frame-Options');
  });

  it('both sites send /api/* to the api container, so the browser sees one origin', () => {
    for (const address of [MAIN, EMBED]) {
      expect(site(address)).toMatch(/handle \/api\/\* \{\s+reverse_proxy api:3100\s+\}/);
    }
  });

  it('the embed site serves files and /embed/* only; every other path goes to the main site', () => {
    const embed = site(EMBED);

    // Directories (`/`) and the app shell itself are not "files" here: they fall through.
    expect(embed).toMatch(/@file \{\s+file\s+not path \*\/ \/index\.html\s+\}/);
    expect(embed).toMatch(/handle \/embed\/\* \{\s+rewrite \* \/index\.html\s+file_server\s+\}/);
    expect(embed).toMatch(
      /handle \{\s+redir https:\/\/schedulr\.piyushydv\.com\{uri\} permanent\s+\}/,
    );
  });
});
