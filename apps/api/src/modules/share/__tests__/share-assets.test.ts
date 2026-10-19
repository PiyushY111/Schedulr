import { Resvg } from '@resvg/resvg-js';
import jsQR from 'jsqr';
import { describe, expect, it, vi } from 'vitest';

import { createFakeMedia } from '../../../lib/media/fake-media';
import { createOgImageService, ogHashOf, renderOgPng } from '../og-image.service';
import { clip, initialsOf } from '../og-template';
import type { OgCard } from '../og-template';
import { qrPng, qrSizeOf, qrSvg } from '../qr.service';

const URL_ = 'https://schedulr.example/priya/intro?utm_source=qr';
const CARD: OgCard = {
  heading: 'Intro call',
  kicker: 'Priya Shah',
  facts: ['30 min', 'Google Meet'],
  initials: 'PS',
};

/** Width and height from a PNG's IHDR chunk. */
const pngSize = (png: Uint8Array) => {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
};

/** Rasterises an image and reads the QR code back. */
function decode(svg: string): string | undefined {
  const image = new Resvg(svg, { fitTo: { mode: 'width', value: 400 } }).render();
  return jsQR(new Uint8ClampedArray(image.pixels), image.width, image.height)?.data;
}

describe('QR codes (Phase 12 M5)', () => {
  it('the SVG decodes to exactly the booking link', async () => {
    expect(decode(await qrSvg(URL_))).toBe(URL_);
  });

  it('the PNG has the requested size', async () => {
    const png = await qrPng(URL_, 256);

    expect(pngSize(png).width).toBe(256);
  });

  it.each([
    [undefined, 512],
    ['300', 300],
    ['10', 128],
    ['99999', 1024],
    ['big', 512],
  ])('size %s → %d px', (raw, size) => {
    expect(qrSizeOf(raw)).toBe(size);
  });
});

describe('Open Graph images', () => {
  it('renders a 1200×630 PNG', async () => {
    const png = await renderOgPng({ ...CARD, heading: 'मुलाक़ात · a long title '.repeat(8) });

    expect(pngSize(png)).toEqual({ width: 1200, height: 630 });
  }, 20_000);

  it('renders each distinct card once: same inputs, same hash, no second render', async () => {
    const media = createFakeMedia();
    const render = vi.fn(() => Promise.resolve(new Uint8Array([1, 2, 3])));
    const og = createOgImageService({ media, render });

    const first = await og.png(CARD);
    const again = await og.png({ ...CARD });

    expect(again.hash).toBe(first.hash);
    expect(render).toHaveBeenCalledOnce();
    expect(media.files.get(`og/${first.hash}.png`)?.contentType).toBe('image/png');
  });

  it('a changed title is a new hash (a new image)', () => {
    expect(ogHashOf({ ...CARD, heading: 'Strategy call' })).not.toBe(ogHashOf(CARD));
  });

  it('clips long headings and makes initials', () => {
    expect(clip('a'.repeat(200)).length).toBe(90);
    expect(clip('Short')).toBe('Short');
    expect(initialsOf('priya shah rao')).toBe('PS');
    expect(initialsOf('  ')).toBe('·');
  });
});
