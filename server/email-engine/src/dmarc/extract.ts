import { gunzipSync } from 'node:zlib';

import { parseMime, walkParts } from '../bounce/mime-parts';
import type { MimePart } from '../bounce/mime-parts';

import { DmarcReportError } from './errors';
import { readZipXml } from './zip';
import type { ArchiveLimits } from './zip';

/** Decompressed report cap and ratio cap (plan: 20 MB, 100×). */
export const DMARC_LIMITS: ArchiveLimits = { maxBytes: 20 * 1024 * 1024, maxRatio: 100 };

export interface ExtractedReport {
  xml: string;
  format: 'xml' | 'gzip' | 'zip';
}

const REPORT_TYPES = new Set([
  'application/zip',
  'application/x-zip-compressed',
  'application/gzip',
  'application/x-gzip',
  'text/xml',
  'application/xml',
]);
const REPORT_NAME = /\.(xml|xml\.gz|gz|zip)$/i;

function filenameOf(part: MimePart): string {
  const disposition = part.headers.get('content-disposition') ?? '';
  const fromDisposition = /filename\*?="?([^";]+)"?/i.exec(disposition)?.[1];
  return (fromDisposition ?? part.params.get('name') ?? '').trim();
}

const isReport = (part: MimePart) =>
  part.parts.length === 0 &&
  (REPORT_TYPES.has(part.contentType) || REPORT_NAME.test(filenameOf(part)));

function decompress(bytes: Buffer, limits: ArchiveLimits): ExtractedReport {
  if (bytes[0] === 0x50 && bytes[1] === 0x4b)
    return { xml: readZipXml(bytes, limits), format: 'zip' };
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    let out: Buffer;
    try {
      out = gunzipSync(bytes, { maxOutputLength: limits.maxBytes });
    } catch {
      throw new DmarcReportError(`report larger than ${String(limits.maxBytes)} bytes, or corrupt`);
    }
    if (out.length / bytes.length > limits.maxRatio) {
      throw new DmarcReportError(`compression ratio over ${String(limits.maxRatio)}×: refused`);
    }
    return { xml: out.toString('utf8'), format: 'gzip' };
  }
  if (bytes.length > limits.maxBytes) throw new DmarcReportError('report too large');
  return { xml: bytes.toString('utf8'), format: 'xml' };
}

/**
 * Phase 10 M10: the aggregate report XML inside a report email (RFC 7489 §7.2.1.1: zip, gzip or
 * plain xml attachment). Throws DmarcReportError with the reason.
 */
export function extractDmarcXml(
  raw: string,
  limits: ArchiveLimits = DMARC_LIMITS,
): ExtractedReport {
  const part = [...walkParts(parseMime(raw))].find(isReport);
  if (part === undefined) throw new DmarcReportError('no report attachment');
  // MIME bodies are decoded to latin1 strings: one char per byte, so this is the attachment.
  return decompress(Buffer.from(part.body, 'latin1'), limits);
}
