import { Check, Link as LinkIcon } from 'lucide-react';
import * as React from 'react';

import { Button, Input, Popover, PopoverAnchor, PopoverContent } from '@scheduler/ui';

interface CopyLinkButtonProps {
  url: string;
  title: string;
}

const COPIED_MS = 2_000;

/**
 * Copies the booking link. Where the Clipboard API is missing or refused (http, iframes,
 * permissions), a popover shows the link selected so it can be copied by hand.
 */
export function CopyLinkButton({ url, title }: CopyLinkButtonProps) {
  const [copied, setCopied] = React.useState(false);
  const [fallbackOpen, setFallbackOpen] = React.useState(false);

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
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setFallbackOpen(true);
    }
  };

  const Icon = copied ? Check : LinkIcon;
  return (
    <Popover open={fallbackOpen} onOpenChange={setFallbackOpen}>
      <PopoverAnchor asChild>
        <Button
          variant="outline"
          size="sm"
          aria-label={`Copy link to ${title}`}
          className="min-h-11 sm:min-h-8"
          onClick={() => void copy()}
        >
          <Icon className="h-4 w-4" aria-hidden="true" />
          <span aria-hidden="true">{copied ? 'Copied' : 'Copy link'}</span>
        </Button>
      </PopoverAnchor>
      <span className="sr-only" aria-live="polite">
        {copied ? 'Link copied' : ''}
      </span>
      <PopoverContent>
        {/* Radix moves focus into the popover; selecting on focus makes copying one keystroke. */}
        <div className="space-y-1.5 text-sm">
          <p className="font-medium">Copy this link</p>
          <Input
            readOnly
            aria-label={`Booking link for ${title}`}
            value={url}
            onFocus={(event) => {
              event.currentTarget.select();
            }}
          />
        </div>
      </PopoverContent>
    </Popover>
  );
}
