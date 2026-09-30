/** RFC 5545 TEXT: backslash, semicolon and comma escaped; line breaks become `\n`. */
export const escapeText = (value: string): string =>
  value
    .replaceAll('\\', '\\\\')
    .replaceAll(';', '\\;')
    .replaceAll(',', '\\,')
    .replace(/\r\n|\r|\n/g, '\\n');

const MAX_PARAM_LENGTH = 200;

/**
 * A parameter value (CN): CR/LF and control characters removed (no line injection), `"` turned
 * into `'` (it cannot be escaped), quoted when it contains `:`, `;` or `,`.
 */
export function paramValue(value: string): string {
  const clean = value
    .replace(/./gsu, (char) => (isControl(char) ? ' ' : char === '"' ? "'" : char))
    .slice(0, MAX_PARAM_LENGTH)
    .trim();
  return /[:;,]/.test(clean) ? `"${clean}"` : clean;
}

const CONTROL_MAX = 0x1f;
const DELETE = 0x7f;
const isControl = (char: string) => {
  const code = char.codePointAt(0) ?? 0;
  return code <= CONTROL_MAX || code === DELETE;
};
