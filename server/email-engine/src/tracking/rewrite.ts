/**
 * Phase 10 M8: rewrites a rendered email's links for click tracking and adds the open pixel.
 * Pure, on the final HTML (before DKIM signing, which signs whatever is stored).
 *
 * The input comes from our own renderer (React Email): attributes are quoted and `<`, `>`, `"`
 * inside them are escaped, so scanning `<a …>` tags is reliable without an HTML parser.
 *
 * Never rewritten: links to our own web app and API (manage, cancel, reschedule, feedback,
 * verify/reset and unsubscribe all carry secrets and must keep working if a scanner prefetches
 * them), and anything that is not an absolute http(s) URL (`mailto:`, `tel:`, `#anchors`).
 */
export interface RewriteOptions {
  /** Origins left alone: the web app and the API. */
  skipOrigins: readonly string[];
  /** The tracked href for the link at `index`. */
  clickUrl: (index: number) => string;
  pixelUrl: string;
}

export interface TrackedLink {
  index: number;
  url: string;
}

export interface RewriteResult {
  html: string;
  links: TrackedLink[];
}

const ANCHOR_TAG = /<a\s[^>]*>/gi;
/** `href` as a whole attribute name (not `data-href`), double- or single-quoted. */
const HREF_ATTR = /(\shref\s*=\s*)(?:"([^"]*)"|'([^']*)')/i;
const BODY_END = /<\/body>/i;

const ENTITIES: Record<string, string> = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>' };

function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name.startsWith('#x') || name.startsWith('#X')) {
      return String.fromCodePoint(Number.parseInt(name.slice(2), 16));
    }
    if (name.startsWith('#')) return String.fromCodePoint(Number.parseInt(name.slice(1), 10));
    return ENTITIES[name.toLowerCase()] ?? whole;
  });
}

const escapeAttribute = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The URL to track, or null when the link must stay as it is. */
function trackableUrl(raw: string, skipOrigins: ReadonlySet<string>): string | null {
  const href = decodeEntities(raw).trim();
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.hostname === '' || skipOrigins.has(url.origin)) return null;
  return href;
}

const originOf = (value: string) => {
  try {
    return new URL(value).origin;
  } catch {
    return value;
  }
};

export function rewriteForTracking(html: string, options: RewriteOptions): RewriteResult {
  const skip = new Set(options.skipOrigins.map(originOf));
  const links: TrackedLink[] = [];

  const rewritten = html.replace(ANCHOR_TAG, (tag) => {
    const match = HREF_ATTR.exec(tag);
    if (match === null) return tag;
    const url = trackableUrl(match[2] ?? match[3] ?? '', skip);
    if (url === null) return tag;
    const index = links.length;
    links.push({ index, url });
    const attribute = `${match[1] ?? ' href='}"${escapeAttribute(options.clickUrl(index))}"`;
    return tag.slice(0, match.index) + attribute + tag.slice(match.index + match[0].length);
  });

  const pixel =
    `<img src="${escapeAttribute(options.pixelUrl)}" width="1" height="1" alt="" ` +
    'style="display:block;width:1px;height:1px;border:0" />';
  const end = rewritten.search(BODY_END);
  const withPixel =
    end === -1 ? rewritten + pixel : rewritten.slice(0, end) + pixel + rewritten.slice(end);

  return { html: withPixel, links };
}
