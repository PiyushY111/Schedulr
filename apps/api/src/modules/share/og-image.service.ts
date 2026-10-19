import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

import { Resvg } from '@resvg/resvg-js';
import satori from 'satori';

import type { MediaPort } from '../../lib/media/media-port';

import type { OgCard } from './og-template';
import { OG_HEIGHT, OG_WIDTH, ogElement } from './og-template';

/** Bump when the template changes: every cached card is then rendered again. */
export const OG_TEMPLATE_VERSION = 1;

const require = createRequire(import.meta.url);

/** Bundled with the app (no network at render): satori reads WOFF, not WOFF2. */
async function loadFonts() {
  const file = (weight: number) =>
    readFile(
      require.resolve(`@fontsource/manrope/files/manrope-latin-${String(weight)}-normal.woff`),
    );
  const [regular, bold] = await Promise.all([file(400), file(700)]);
  return [
    { name: 'Manrope', data: regular, weight: 400 as const, style: 'normal' as const },
    { name: 'Manrope', data: bold, weight: 700 as const, style: 'normal' as const },
  ];
}

/** The cache key: the same card always maps to the same image. */
export const ogHashOf = (card: OgCard): string =>
  createHash('sha256')
    .update(JSON.stringify({ v: OG_TEMPLATE_VERSION, card }))
    .digest('hex')
    .slice(0, 32);

export interface OgImageDeps {
  media: MediaPort;
  /** The renderer (tests count calls); satori + resvg by default. */
  render?: (card: OgCard) => Promise<Uint8Array>;
}

let fonts: ReturnType<typeof loadFonts> | null = null;

/** satori (elements → SVG) then resvg (SVG → PNG), 1200×630. ~50–150 ms: always cached. */
export async function renderOgPng(card: OgCard): Promise<Uint8Array> {
  fonts ??= loadFonts();
  const svg = await satori(ogElement(card) as Parameters<typeof satori>[0], {
    width: OG_WIDTH,
    height: OG_HEIGHT,
    fonts: await fonts,
  });
  return new Resvg(svg, { fitTo: { mode: 'width', value: OG_WIDTH } }).render().asPng();
}

/**
 * Phase 12 M5: a share card's PNG, rendered once per distinct card and kept in the media store
 * under its hash (`og/<hash>.png`); a changed title or name is a new hash, so a new image.
 */
export function createOgImageService({ media, render = renderOgPng }: OgImageDeps) {
  return {
    hashOf: ogHashOf,
    async png(card: OgCard): Promise<{ hash: string; body: Uint8Array }> {
      const hash = ogHashOf(card);
      const key = `og/${hash}.png`;
      const cached = await media.get(key);
      if (cached !== null) return { hash, body: cached.body };
      const body = await render(card);
      await media.put(key, { body, contentType: 'image/png' });
      return { hash, body };
    },
  };
}

export type OgImageService = ReturnType<typeof createOgImageService>;
