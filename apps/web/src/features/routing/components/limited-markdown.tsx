import * as React from 'react';

/**
 * Phase 13 M4: a routing form's message. Plain text with a small markdown subset — paragraphs
 * (blank line), line breaks, `**bold**`, `*italic*` and `[label](https://…)` links — built as
 * React elements, never HTML, so nothing the owner typed can run. Other links stay text.
 */
const INLINE = /\*\*([^*]+)\*\*|\*([^*]+)\*|\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g;

function inline(text: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(INLINE)) {
    const index = match.index;
    if (index > last) nodes.push(text.slice(last, index));
    const key = `${keyPrefix}-${String(index)}`;
    const [, bold, italic, label, href] = match;
    if (bold !== undefined) nodes.push(<strong key={key}>{bold}</strong>);
    else if (italic !== undefined) nodes.push(<em key={key}>{italic}</em>);
    else if (label !== undefined && href !== undefined)
      nodes.push(
        <a
          key={key}
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium text-primary underline underline-offset-4"
        >
          {label}
        </a>,
      );
    last = index + match[0].length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

export function LimitedMarkdown({ text }: { text: string }) {
  const paragraphs = text
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph !== '');
  return (
    <div className="space-y-3">
      {paragraphs.map((paragraph, p) => (
        <p key={p} className="whitespace-pre-line">
          {paragraph.split('\n').map((line, l) => (
            <React.Fragment key={l}>
              {l > 0 && <br />}
              {inline(line, `${String(p)}-${String(l)}`)}
            </React.Fragment>
          ))}
        </p>
      ))}
    </div>
  );
}
