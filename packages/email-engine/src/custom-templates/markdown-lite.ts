import type { Token, VariableToken } from './tokenizer';

/**
 * Restricted Markdown (decision D1): paragraphs, hard line breaks, `**bold**`, `*italic*`,
 * `[text](target)` and `- ` lists. Nothing else has meaning, and there is no raw HTML: every
 * character outside these constructs is text, escaped by the renderer.
 */
export type Inline =
  | { type: 'text'; value: string }
  | { type: 'variable'; token: VariableToken }
  | { type: 'strong' | 'em'; children: Inline[] }
  | { type: 'link'; children: Inline[]; href: LinkTarget }
  | { type: 'br' };

/** `offset`: where the target starts in the source (for the editor's issue list). */
export type LinkTarget =
  | { kind: 'variable'; token: VariableToken; offset: number }
  | { kind: 'literal'; url: string; offset: number }
  /** Text mixed with variables, which can never be a safe target. */
  | { kind: 'mixed'; offset: number };

export type Block = { type: 'p'; children: Inline[] } | { type: 'ul'; items: Inline[][] };

/** A variable inside the working string: one private-use character the source cannot contain. */
const SLOT = '\uE000';
const LIST_ITEM = /^[ \t]*- /;

interface Prepared {
  text: string;
  /** Source offset of each character of `text`. */
  origin: number[];
  /** Index in `text` → the variable that slot stands for. */
  slots: Map<number, VariableToken>;
}

function prepare(tokens: readonly Token[]): Prepared {
  let text = '';
  const origin: number[] = [];
  const slots = new Map<number, VariableToken>();
  for (const token of tokens) {
    if (token.type === 'variable') {
      slots.set(text.length, token);
      origin.push(token.offset);
      text += SLOT;
      continue;
    }
    for (let i = 0; i < token.value.length; i += 1) {
      origin.push(token.offset + i);
      const char = token.value.charAt(i);
      // A stray private-use character from the source must not pose as a variable slot.
      text += char === SLOT ? '\uFFFD' : char;
    }
  }
  return { text, origin, slots };
}

const isSpace = (char: string) => char === '' || /\s/.test(char);

/**
 * Where `marker` (opened at `open`) closes before `to`, or -1. Flanking as in CommonMark: the
 * opener is followed by a non-space, the closer preceded by one, and a single `*` never pairs with
 * half of a `**` (so `2 * 3` and `**open` stay text).
 */
function closingMarker(s: string, marker: '*' | '**', open: number, to: number): number {
  const start = open + marker.length;
  if (isSpace(s.charAt(start))) return -1;
  for (let close = s.indexOf(marker, start + 1); close !== -1 && close < to;) {
    const partOfStrong =
      marker === '*' && (s.charAt(close + 1) === '*' || s.charAt(close - 1) === '*');
    if (!isSpace(s.charAt(close - 1)) && !partOfStrong) return close;
    close = s.indexOf(marker, close + (partOfStrong ? 2 : 1));
  }
  return -1;
}

function parseInline(doc: Prepared, from: number, to: number, inLink = false): Inline[] {
  const { text: s, slots } = doc;
  const nodes: Inline[] = [];
  let buffer = '';
  const flush = () => {
    if (buffer !== '') nodes.push({ type: 'text', value: buffer });
    buffer = '';
  };

  let i = from;
  while (i < to) {
    const char = s.charAt(i);
    const slot = slots.get(i);
    if (char === SLOT && slot !== undefined) {
      flush();
      nodes.push({ type: 'variable', token: slot });
      i += 1;
      continue;
    }
    if (s.startsWith('**', i)) {
      const close = closingMarker(s, '**', i, to);
      if (close !== -1) {
        flush();
        nodes.push({ type: 'strong', children: parseInline(doc, i + 2, close, inLink) });
        i = close + 2;
        continue;
      }
      buffer += '**';
      i += 2;
      continue;
    }
    if (char === '*') {
      const close = closingMarker(s, '*', i, to);
      if (close !== -1) {
        flush();
        nodes.push({ type: 'em', children: parseInline(doc, i + 1, close, inLink) });
        i = close + 1;
        continue;
      }
    }
    if (char === '[' && !inLink) {
      const link = parseLink(doc, i, to);
      if (link !== null) {
        flush();
        nodes.push(link.node);
        i = link.end;
        continue;
      }
    }
    buffer += char;
    i += 1;
  }
  flush();
  return nodes;
}

function parseLink(doc: Prepared, start: number, to: number): { node: Inline; end: number } | null {
  const s = doc.text;
  const closeText = s.indexOf(']', start + 1);
  if (closeText === -1 || closeText >= to || s.charAt(closeText + 1) !== '(') return null;
  const closeTarget = s.indexOf(')', closeText + 2);
  if (closeTarget === -1 || closeTarget >= to) return null;
  return {
    node: {
      type: 'link',
      children: parseInline(doc, start + 1, closeText, true),
      href: targetOf(doc, closeText + 2, closeTarget),
    },
    end: closeTarget + 1,
  };
}

function targetOf(doc: Prepared, from: number, to: number): LinkTarget {
  const raw = doc.text.slice(from, to);
  const lead = raw.length - raw.trimStart().length;
  const trimmed = raw.trim();
  const at = from + lead;
  const offset = doc.origin[at] ?? doc.origin[from] ?? doc.origin.at(-1) ?? 0;
  const slot = doc.slots.get(at);
  if (trimmed === SLOT && slot !== undefined) return { kind: 'variable', token: slot, offset };
  if (trimmed.includes(SLOT)) return { kind: 'mixed', offset };
  return { kind: 'literal', url: trimmed, offset };
}

/** Tokens (from {@link tokenize}) → blocks. Lines are split on LF (callers normalise CRLF). */
export function parseMarkdownLite(tokens: readonly Token[]): Block[] {
  const doc = prepare(tokens);
  const blocks: Block[] = [];
  let paragraph: Inline[] | null = null;
  let list: Inline[][] | null = null;

  let lineStart = 0;
  while (lineStart <= doc.text.length) {
    const newline = doc.text.indexOf('\n', lineStart);
    const lineEnd = newline === -1 ? doc.text.length : newline;
    const line = doc.text.slice(lineStart, lineEnd);
    const item = LIST_ITEM.exec(line);
    if (line.trim() === '') {
      paragraph = null;
      list = null;
    } else if (item !== null) {
      paragraph = null;
      if (list === null) {
        list = [];
        blocks.push({ type: 'ul', items: list });
      }
      list.push(parseInline(doc, lineStart + item[0].length, lineEnd));
    } else {
      list = null;
      if (paragraph === null) {
        paragraph = [];
        blocks.push({ type: 'p', children: paragraph });
      } else {
        paragraph.push({ type: 'br' });
      }
      paragraph.push(...parseInline(doc, lineStart, lineEnd));
    }
    if (newline === -1) break;
    lineStart = newline + 1;
  }
  return blocks;
}
