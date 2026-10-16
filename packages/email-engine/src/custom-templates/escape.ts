const HTML_ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** Text content: every character with meaning in HTML becomes an entity. */
export const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char] ?? char);

/** Attribute values are always double-quoted here, so the same escaping covers them. */
export const escapeAttr = escapeHtml;

/** CR, LF, NEL and the Unicode line/paragraph separators: anything that could end a header. */
const HEADER_BREAKS = /[\r\n\u0085\u2028\u2029]+/g;

/** A subject is one header line: breaks become spaces, runs of whitespace collapse. */
export const stripHeaderBreaks = (value: string): string =>
  value.replace(HEADER_BREAKS, ' ').replace(/\s+/g, ' ').trim();

/** Plain http is for local development only (same rule as the React Email link schema). */
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** An owner-written link target: absolute https only. */
export function isHttpsUrl(value: string): boolean {
  if (!URL.canParse(value)) return false;
  return new URL(value).protocol === 'https:';
}

/** A link our own code fills in (manage, meeting, feedback URLs): https, or http on localhost. */
export function isSafeVariableUrl(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === 'https:' || (url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname));
}
