import { useQuery } from '@tanstack/react-query';
import { Copy } from 'lucide-react';

import { usernameIssue } from '@scheduler/shared';
import { Button } from '@scheduler/ui';

import { useDebouncedValue } from '../../../lib/use-debounced-value.ts';
import { usernameAvailabilityQueryOptions } from '../api.ts';

const DEBOUNCE_MS = 400;

const REASONS: Readonly<Record<string, string>> = {
  length: 'Use 3 to 30 characters',
  format: 'Use letters, numbers and single hyphens',
  reserved: 'That name is reserved',
  taken: 'That name is taken',
};

interface UsernameStatusProps {
  value: string;
  current: string;
  id: string;
}

/**
 * Live availability: rule problems are explained at once (no request); otherwise the server is
 * asked once typing pauses, and older answers are never shown for newer input.
 */
export function UsernameStatus({ value, current, id }: UsernameStatusProps) {
  const normalized = value.trim().toLowerCase();
  const localIssue = normalized.length > 0 ? usernameIssue(normalized) : undefined;
  const debounced = useDebouncedValue(normalized, DEBOUNCE_MS);
  const wantsServer = normalized.length > 0 && localIssue === undefined && normalized !== current;
  const { data, isError, isFetching } = useQuery({
    ...usernameAvailabilityQueryOptions(debounced),
    enabled: wantsServer && debounced === normalized,
  });

  let status = '';
  let bad = false;
  if (localIssue !== undefined) {
    status = REASONS[localIssue] ?? '';
    bad = true;
  } else if (!wantsServer) {
    status = '';
  } else if (debounced !== normalized || isFetching) {
    status = 'Checking…';
  } else if (isError) {
    status = 'Could not check right now';
  } else if (data) {
    status = data.available ? 'Available' : (REASONS[data.reason] ?? '');
    bad = !data.available;
  }

  const publicUrl = `${window.location.origin}/${normalized}`;
  return (
    <div className="space-y-1 text-sm">
      <p id={id} aria-live="polite" className={bad ? 'text-destructive' : 'text-muted-foreground'}>
        {status}
      </p>
      <div className="flex items-center gap-2 text-muted-foreground">
        <span className="truncate font-mono text-xs">{publicUrl}</span>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Copy public link"
          onClick={() => {
            void navigator.clipboard.writeText(publicUrl);
          }}
        >
          <Copy className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}
