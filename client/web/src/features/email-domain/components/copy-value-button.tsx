import { Check, Copy } from 'lucide-react';
import * as React from 'react';

import { Button, toast } from '@scheduler/ui';

const COPIED_MS = 2_000;

/** Copies a DNS value; where the Clipboard API is refused, says to select it by hand. */
export function CopyValueButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = React.useState(false);

  React.useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => {
      setCopied(false);
    }, COPIED_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [copied]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      toast.error('Copying is blocked here: select the value and copy it by hand.');
    }
  };

  const Icon = copied ? Check : Copy;
  return (
    <>
      <Button variant="ghost" size="sm" aria-label={`Copy ${label}`} onClick={() => void copy()}>
        <Icon aria-hidden className="size-4" />
      </Button>
      <span className="sr-only" aria-live="polite">
        {copied ? `${label} copied` : ''}
      </span>
    </>
  );
}
