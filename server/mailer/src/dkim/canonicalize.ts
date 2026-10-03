/** RFC 6376 §3.4 "relaxed" canonicalization, on CRLF-delimited messages. */

const CRLF = '\r\n';

export interface HeaderField {
  /** Lower-cased field name. */
  name: string;
  /** The field exactly as written, folding included, without the final CRLF. */
  raw: string;
}

/** Splits a message into its header fields (in order) and its body. */
export function splitMessage(message: string): { headers: HeaderField[]; body: string } {
  const end = message.indexOf(`${CRLF}${CRLF}`);
  const head = end === -1 ? message : message.slice(0, end);
  const body = end === -1 ? '' : message.slice(end + 2 * CRLF.length);
  const headers: HeaderField[] = [];
  for (const line of head.split(CRLF)) {
    const last = headers.at(-1);
    if (/^[ \t]/.test(line) && last !== undefined) {
      last.raw += `${CRLF}${line}`;
    } else if (line.length > 0) {
      headers.push({ name: line.slice(0, line.indexOf(':')).trim().toLowerCase(), raw: line });
    }
  }
  return { headers, body };
}

/** `name:value` with the name lower-cased, unfolded, whitespace runs collapsed, ends trimmed. */
export function relaxedHeader(raw: string): string {
  const colon = raw.indexOf(':');
  const name = raw.slice(0, colon).trim().toLowerCase();
  const value = raw
    .slice(colon + 1)
    .replace(/\r\n(?=[ \t])/g, '')
    .replace(/[ \t]+/g, ' ')
    .trim();
  return `${name}:${value}`;
}

/** Whitespace runs collapsed, trailing whitespace and trailing empty lines removed. */
export function relaxedBody(body: string): string {
  const lines = body.split(CRLF).map((line) => line.replace(/[ \t]+/g, ' ').replace(/ $/, ''));
  while (lines.length > 0 && lines.at(-1) === '') lines.pop();
  return lines.length === 0 ? '' : `${lines.join(CRLF)}${CRLF}`;
}

/**
 * The header fields `h=` names, picked bottom-up (RFC 6376 §5.4.2). A name listed more often than
 * the field occurs contributes nothing for the extra entries: that is oversigning, and it makes
 * any field of that name added later break the signature.
 */
export function selectSignedHeaders(
  headers: readonly HeaderField[],
  names: readonly string[],
): HeaderField[] {
  const remaining = [...headers];
  const selected: HeaderField[] = [];
  for (const name of names) {
    for (let index = remaining.length - 1; index >= 0; index -= 1) {
      const field = remaining[index];
      if (field?.name === name) {
        selected.push(field);
        remaining.splice(index, 1);
        break;
      }
    }
  }
  return selected;
}
