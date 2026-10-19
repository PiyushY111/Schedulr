import QRCode from 'qrcode';

/** Pixels per side of a PNG QR code (an SVG scales freely). */
export const QR_SIZES = { min: 128, max: 1024, default: 512 } as const;

const OPTIONS = { errorCorrectionLevel: 'M', margin: 2 } as const;

/** Phase 12 M5: a booking link as a QR code (error-correction level M). */
export const qrSvg = (url: string): Promise<string> =>
  QRCode.toString(url, { ...OPTIONS, type: 'svg' });

export const qrPng = (url: string, size: number): Promise<Buffer> =>
  QRCode.toBuffer(url, { ...OPTIONS, type: 'png', width: size });

/** `?size=` within the limits; anything else is the default. */
export function qrSizeOf(raw: unknown): number {
  const size = typeof raw === 'string' ? Number.parseInt(raw, 10) : Number.NaN;
  if (!Number.isFinite(size)) return QR_SIZES.default;
  return Math.min(QR_SIZES.max, Math.max(QR_SIZES.min, size));
}
