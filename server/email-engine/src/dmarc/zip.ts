import { inflateRawSync } from 'node:zlib';

import { DmarcReportError } from './errors';

export interface ArchiveLimits {
  /** Largest decompressed report accepted. */
  maxBytes: number;
  /** Largest decompressed / compressed ratio accepted (zip bombs compress ~1000×). */
  maxRatio: number;
}

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const EOCD_MIN = 22;
const EOCD_SEARCH = EOCD_MIN + 0xffff;
const STORED = 0;
const DEFLATE = 8;

/** Only plain relative names: no `..`, no absolute paths, no backslashes. */
const isSafeName = (name: string) =>
  !name.startsWith('/') && !name.includes('\\') && !name.split('/').includes('..');

function findEndOfDirectory(zip: Buffer): number {
  for (let at = zip.length - EOCD_MIN; at >= Math.max(0, zip.length - EOCD_SEARCH); at -= 1) {
    if (zip.readUInt32LE(at) === EOCD) return at;
  }
  throw new DmarcReportError('not a zip archive');
}

function checkRatio(out: number, packed: number, limits: ArchiveLimits) {
  if (packed > 0 && out / packed > limits.maxRatio) {
    throw new DmarcReportError(`compression ratio over ${String(limits.maxRatio)}×: refused`);
  }
}

/**
 * Phase 10 M10: the first `.xml` entry of a report zip, read through the central directory (sizes
 * there are reliable even when local headers defer them). Size and ratio are checked from the
 * directory before inflating, and inflation stops at `maxBytes`.
 */
export function readZipXml(zip: Buffer, limits: ArchiveLimits): string {
  if (zip.length < EOCD_MIN) throw new DmarcReportError('not a zip archive');
  const end = findEndOfDirectory(zip);
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  for (let i = 0; i < count; i += 1) {
    if (at + 46 > zip.length || zip.readUInt32LE(at) !== CENTRAL) {
      throw new DmarcReportError('corrupt zip directory');
    }
    const method = zip.readUInt16LE(at + 10);
    const packed = zip.readUInt32LE(at + 20);
    const size = zip.readUInt32LE(at + 24);
    const nameLength = zip.readUInt16LE(at + 28);
    const skip = zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
    const local = zip.readUInt32LE(at + 42);
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength);
    at += 46 + nameLength + skip;
    if (!name.toLowerCase().endsWith('.xml')) continue;
    if (!isSafeName(name)) throw new DmarcReportError(`unsafe entry name "${name}"`);
    if (size > limits.maxBytes)
      throw new DmarcReportError(`report larger than ${String(limits.maxBytes)} bytes`);
    checkRatio(size, packed, limits);
    if (zip.readUInt32LE(local) !== LOCAL) throw new DmarcReportError('corrupt zip entry');
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const data = zip.subarray(start, start + packed);
    if (method === STORED) return data.toString('utf8');
    if (method !== DEFLATE) throw new DmarcReportError(`unsupported zip method ${String(method)}`);
    let out: Buffer;
    try {
      out = inflateRawSync(data, { maxOutputLength: limits.maxBytes });
    } catch {
      throw new DmarcReportError(`report larger than ${String(limits.maxBytes)} bytes, or corrupt`);
    }
    checkRatio(out.length, packed, limits);
    return out.toString('utf8');
  }
  throw new DmarcReportError('no .xml entry in the zip');
}
