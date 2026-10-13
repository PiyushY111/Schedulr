/** Where something sits in the source, for the editor (1-based line and column). */
export interface SourcePosition {
  offset: number;
  line: number;
  column: number;
}

export interface TextToken extends SourcePosition {
  type: 'text';
  value: string;
}

export interface VariableToken extends SourcePosition {
  type: 'variable';
  name: string;
  /** Offset just after the closing `}}`. */
  end: number;
}

export type Token = TextToken | VariableToken;

export interface TokenIssue extends SourcePosition {
  code: 'malformed_token';
  message: string;
}

export interface Tokenized {
  tokens: Token[];
  issues: TokenIssue[];
}

const OPEN = '{{';
const CLOSE = '}}';
const NAME = /^[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)*$/;

/** Offset → line/column, computed once per source. */
export function positionsOf(source: string): (offset: number) => SourcePosition {
  const lineStarts = [0];
  for (let i = 0; i < source.length; i += 1) if (source[i] === '\n') lineStarts.push(i + 1);
  return (offset) => {
    let line = 0;
    while (line + 1 < lineStarts.length && (lineStarts[line + 1] ?? Infinity) <= offset) line += 1;
    return { offset, line: line + 1, column: offset - (lineStarts[line] ?? 0) + 1 };
  };
}

/** Why a `{{ … }}` is not a variable, or null when `inner` is a valid name. */
function problemOf(inner: string): string | null {
  if (inner.includes(OPEN)) return 'Nested {{';
  const name = inner.trim();
  if (name === '') return 'Empty {{ }}';
  return NAME.test(name) ? null : 'Variable names use letters, digits, _ and .';
}

/**
 * Source → text and `{{ variable }}` tokens with positions. Logic-free by construction: anything
 * that is not a plain dotted name is a `malformed_token` issue and stays literal text. `\{{` is a
 * literal `{{`.
 */
export function tokenize(source: string): Tokenized {
  const at = positionsOf(source);
  const tokens: Token[] = [];
  const issues: TokenIssue[] = [];
  let text = '';
  let textStart = 0;

  const flush = (nextStart: number) => {
    if (text !== '') tokens.push({ type: 'text', value: text, ...at(textStart) });
    text = '';
    textStart = nextStart;
  };
  const literal = (value: string, from: number) => {
    if (text === '') textStart = from;
    text += value;
  };

  let i = 0;
  while (i < source.length) {
    if (source.startsWith(`\\${OPEN}`, i)) {
      flush(i);
      tokens.push({ type: 'text', value: OPEN, ...at(i) });
      i += OPEN.length + 1;
      textStart = i;
      continue;
    }
    if (!source.startsWith(OPEN, i)) {
      literal(source.charAt(i), i);
      i += 1;
      continue;
    }
    if (source.charAt(i + OPEN.length) === '{') {
      const close = source.indexOf('}}}', i);
      const end = close === -1 ? source.length : close + 3;
      issues.push({
        code: 'malformed_token',
        message: 'Triple braces are not supported',
        ...at(i),
      });
      literal(source.slice(i, end), i);
      i = end;
      continue;
    }
    const close = source.indexOf(CLOSE, i + OPEN.length);
    if (close === -1) {
      issues.push({ code: 'malformed_token', message: 'Unclosed {{', ...at(i) });
      literal(source.slice(i), i);
      break;
    }
    const inner = source.slice(i + OPEN.length, close);
    const end = close + CLOSE.length;
    const problem = problemOf(inner);
    if (problem !== null) {
      issues.push({ code: 'malformed_token', message: problem, ...at(i) });
      literal(source.slice(i, end), i);
    } else {
      flush(end);
      tokens.push({ type: 'variable', name: inner.trim(), end, ...at(i) });
    }
    i = end;
  }
  flush(source.length);
  return { tokens, issues };
}
