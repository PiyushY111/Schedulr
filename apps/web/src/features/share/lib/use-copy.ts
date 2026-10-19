import * as React from 'react';

const CLEAR_MS = 3_000;

/**
 * Copies text and says how it went, for a polite live region: "Copied", or where the clipboard
 * is missing or refused (http, permissions) a hint to copy by hand. The message clears itself.
 */
export function useCopy() {
  const [announcement, setAnnouncement] = React.useState('');

  React.useEffect(() => {
    if (announcement === '') return;
    const timer = setTimeout(() => {
      setAnnouncement('');
    }, CLEAR_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [announcement]);

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setAnnouncement('Copied');
    } catch {
      setAnnouncement('Could not copy. Select the text and copy it yourself.');
    }
  };

  return { announcement, copy };
}
