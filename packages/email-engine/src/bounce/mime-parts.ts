/**
 * A small, strict MIME reader for delivery and feedback reports: header fields, the parts of
 * multipart bodies (nested), and transfer decoding. mailparser hides `message/delivery-status`
 * parts, which are the whole point here.
 */

export interface MimePart {
  /** Lower-cased names; folded lines joined. Repeated fields keep the first value. */
  headers: Map<string, string>;
  /** Lower-cased `type/subtype`. */
  contentType: string;
  params: Map<string, string>;
  /** Decoded body (latin1 bytes as a string; reports are ASCII). */
  body: string;
  parts: MimePart[];
}

const MAX_DEPTH = 5;

export function parseHeaderBlock(block: string): Map<string, string> {
  const headers = new Map<string, string>();
  const unfolded = block.replace(/\r?\n[ \t]+/g, ' ');
  for (const line of unfolded.split(/\r?\n/)) {
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    const name = line.slice(0, colon).trim().toLowerCase();
    if (!headers.has(name)) headers.set(name, line.slice(colon + 1).trim());
  }
  return headers;
}

function parseContentType(value: string | undefined): {
  type: string;
  params: Map<string, string>;
} {
  const [type = 'text/plain', ...rest] = (value ?? 'text/plain').split(';');
  const params = new Map<string, string>();
  for (const param of rest) {
    const eq = param.indexOf('=');
    if (eq === -1) continue;
    params.set(
      param.slice(0, eq).trim().toLowerCase(),
      param
        .slice(eq + 1)
        .trim()
        .replace(/^"(.*)"$/, '$1'),
    );
  }
  return { type: type.trim().toLowerCase(), params };
}

function decodeQuotedPrintable(text: string): string {
  return text
    .replace(/=\r?\n/g, '')
    .replace(/=([0-9A-Fa-f]{2})/g, (_match, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}

function decodeBody(body: string, encoding: string | undefined): string {
  switch (encoding?.trim().toLowerCase()) {
    case 'base64':
      return Buffer.from(body.replace(/\s+/g, ''), 'base64').toString('latin1');
    case 'quoted-printable':
      return decodeQuotedPrintable(body);
    default:
      return body;
  }
}

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function parseMime(raw: string, depth = 0): MimePart {
  const split = /\r?\n\r?\n/.exec(raw);
  const head = split === null ? raw : raw.slice(0, split.index);
  const rest = split === null ? '' : raw.slice(split.index + split[0].length);
  const headers = parseHeaderBlock(head);
  const { type, params } = parseContentType(headers.get('content-type'));
  const boundary = params.get('boundary');

  if (!type.startsWith('multipart/') || boundary === undefined || depth >= MAX_DEPTH) {
    return {
      headers,
      contentType: type,
      params,
      body: decodeBody(rest, headers.get('content-transfer-encoding')),
      parts: [],
    };
  }
  const delimiter = new RegExp(`(?:^|\\r?\\n)--${escapeRegex(boundary)}(--)?[ \\t]*(?:\\r?\\n|$)`);
  const chunks = rest.split(delimiter);
  const parts: MimePart[] = [];
  // split() with groups interleaves captures: [preamble, end?, part, end?, part, ...].
  for (let index = 2; index < chunks.length; index += 2) {
    const chunk = chunks[index];
    if (chunk === undefined || chunks[index - 1] === '--') break;
    parts.push(parseMime(chunk, depth + 1));
  }
  return { headers, contentType: type, params, body: '', parts };
}

/** Every leaf and container part, depth-first. */
export function* walkParts(part: MimePart): Generator<MimePart> {
  yield part;
  for (const child of part.parts) yield* walkParts(child);
}
