import { describe, expect, it, vi } from 'vitest';

import { copyRich } from '../lib/clipboard.ts';

/** Phase 11 M6: "Copy" puts both the HTML and the plain text on the clipboard. */

const SNIPPET = { html: '<table><tr><td>Pick a time</td></tr></table>', text: 'Pick a time' };

class FakeClipboardItem {
  constructor(readonly items: Record<string, Blob>) {}
  get types() {
    return Object.keys(this.items);
  }
}

function fakeClipboard() {
  return {
    write: vi.fn((_items: unknown[]) => Promise.resolve()),
    writeText: vi.fn((_text: string) => Promise.resolve()),
  };
}

describe('copyRich', () => {
  it('writes text/html and text/plain together where ClipboardItem exists', async () => {
    const clipboard = fakeClipboard();

    const result = await copyRich(SNIPPET, {
      clipboard,
      ClipboardItem: FakeClipboardItem as unknown as typeof ClipboardItem,
    });

    expect(result).toBe('rich');
    expect(clipboard.writeText).not.toHaveBeenCalled();
    const [item] = clipboard.write.mock.calls[0]?.[0] as FakeClipboardItem[];
    expect(item?.types).toEqual(['text/html', 'text/plain']);
    expect(await item?.items['text/html']?.text()).toBe(SNIPPET.html);
    expect(await item?.items['text/plain']?.text()).toBe(SNIPPET.text);
  });

  it('falls back to plain text where ClipboardItem is missing', async () => {
    const clipboard = fakeClipboard();

    const result = await copyRich(SNIPPET, { clipboard, ClipboardItem: undefined });

    expect(result).toBe('plain');
    expect(clipboard.write).not.toHaveBeenCalled();
    expect(clipboard.writeText).toHaveBeenCalledWith(SNIPPET.text);
  });

  it('falls back to plain text when the browser refuses rich content', async () => {
    const clipboard = fakeClipboard();
    clipboard.write.mockRejectedValueOnce(new DOMException('Denied', 'NotAllowedError'));

    const result = await copyRich(SNIPPET, {
      clipboard,
      ClipboardItem: FakeClipboardItem as unknown as typeof ClipboardItem,
    });

    expect(result).toBe('plain');
    expect(clipboard.writeText).toHaveBeenCalledWith(SNIPPET.text);
  });

  it('fails when there is no clipboard at all', async () => {
    await expect(copyRich(SNIPPET, { clipboard: undefined })).rejects.toThrow(/clipboard/i);
  });
});
