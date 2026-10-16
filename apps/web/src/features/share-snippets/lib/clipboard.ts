/** The parts of the clipboard API this helper uses (injectable for tests). */
export interface ClipboardLike {
  write(items: ClipboardItem[]): Promise<void>;
  writeText(text: string): Promise<void>;
}

export interface CopyTarget {
  clipboard?: ClipboardLike | undefined;
  ClipboardItem?: typeof ClipboardItem | undefined;
}

/** `rich`: HTML and plain text; `plain`: plain text only (older browsers, refused rich write). */
export type CopyResult = 'rich' | 'plain';

const browserTarget = (): CopyTarget => ({
  clipboard: typeof navigator === 'undefined' ? undefined : navigator.clipboard,
  ClipboardItem: typeof ClipboardItem === 'undefined' ? undefined : ClipboardItem,
});

/**
 * Phase 11 M6: puts the snippet on the clipboard as HTML *and* plain text, so pasting into Gmail
 * or Outlook keeps the buttons and a plain-text editor still gets the links. Where
 * `ClipboardItem` is missing, or the browser refuses rich content, only the text is copied.
 */
export async function copyRich(
  { html, text }: { html: string; text: string },
  target: CopyTarget = browserTarget(),
): Promise<CopyResult> {
  const { clipboard, ClipboardItem: Item } = target;
  if (clipboard === undefined) throw new Error('The clipboard is not available here');
  if (Item !== undefined) {
    try {
      await clipboard.write([
        new Item({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([text], { type: 'text/plain' }),
        }),
      ]);
      return 'rich';
    } catch {
      // Some browsers expose ClipboardItem but refuse HTML: the text still carries every link.
    }
  }
  await clipboard.writeText(text);
  return 'plain';
}
