/** Header sections larger than this are cut (a sane message has a few KB). */
const MAX_HEADER_CHARS = 64 * 1024;

/**
 * Phase 10 M6: the header section of a built (and signed) message, for the message log. Only
 * what comes before the first blank line: the body is never part of it.
 */
export function headerBlockOf(raw: Buffer): string {
  const text = raw.toString('utf8');
  const crlf = text.indexOf('\r\n\r\n');
  const lf = text.indexOf('\n\n');
  const candidates = [crlf, lf].filter((index) => index >= 0);
  const end = candidates.length === 0 ? text.length : Math.min(...candidates);
  return text.slice(0, Math.min(end, MAX_HEADER_CHARS));
}
