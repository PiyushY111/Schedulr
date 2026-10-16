import { Button, Skeleton, toast } from '@scheduler/ui';

import { FormAlert } from '../../../components/form-field.tsx';
import { formErrorMessage } from '../../../lib/form-errors.ts';
import { useMessageHeaders } from '../api.ts';

/** Long base64 (`b=` of DKIM-Signature) wraps in the middle of nowhere: show its ends only. */
const shortenSignature = (headers: string) =>
  headers.replace(/(\bb=)([A-Za-z0-9+/=\s]{40,})/g, (_all, prefix: string, value: string) => {
    const compact = value.replace(/\s+/g, '');
    return `${prefix}${compact.slice(0, 16)}…${compact.slice(-8)}`;
  });

/** The headers as sent (monospace); copy gives the full, unshortened text. */
export function HeadersView({ id }: { id: string }) {
  const headers = useMessageHeaders(id);
  if (headers.isError) return <FormAlert message={formErrorMessage(headers.error)} />;
  if (headers.data === undefined)
    return <Skeleton className="h-40 w-full" aria-label="Loading headers" />;
  const text = headers.data;
  return (
    <div className="space-y-2">
      <Button
        variant="outline"
        size="sm"
        aria-label="Copy headers"
        onClick={() => {
          navigator.clipboard
            .writeText(text)
            .then(() => toast.success('Headers copied'))
            .catch(() => toast.error('Could not copy; select the text instead'));
        }}
      >
        Copy
      </Button>
      <pre className="max-h-[32rem] overflow-auto whitespace-pre-wrap break-all rounded-md border bg-muted/40 p-3 font-mono text-xs">
        {shortenSignature(text)}
      </pre>
    </div>
  );
}
