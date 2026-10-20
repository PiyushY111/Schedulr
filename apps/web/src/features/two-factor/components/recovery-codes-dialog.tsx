import { Copy, Download } from 'lucide-react';
import * as React from 'react';

import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  toast,
} from '@scheduler/ui';

interface RecoveryCodesDialogProps {
  /** Shown once: closing the dialog is the last chance to keep them. */
  codes: readonly string[] | undefined;
  onClose: () => void;
}

const FILE_NAME = 'schedulr-recovery-codes.txt';

function download(codes: readonly string[]) {
  const text = [
    'Schedulr recovery codes',
    'Each code works once. Keep them somewhere safe, away from your phone.',
    '',
    ...codes,
    '',
  ].join('\n');
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = FILE_NAME;
  link.click();
  URL.revokeObjectURL(url);
}

/**
 * F01: the ten recovery codes, once. Close stays disabled until the owner ticks "I've saved these",
 * and Escape or an outside click cannot dismiss it before that.
 */
export function RecoveryCodesDialog({ codes, onClose }: RecoveryCodesDialogProps) {
  const [saved, setSaved] = React.useState(false);
  const open = codes !== undefined;

  const close = () => {
    if (!saved) return;
    setSaved(false);
    onClose();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Save your recovery codes</DialogTitle>
          <DialogDescription>
            If you lose your phone, each of these codes signs you in once. This is the only time
            they are shown.
          </DialogDescription>
        </DialogHeader>
        <ol
          aria-label="Recovery codes"
          className="grid grid-cols-2 gap-2 rounded-md border bg-muted/40 p-4 font-mono text-sm"
        >
          {codes?.map((code) => (
            <li key={code}>{code}</li>
          ))}
        </ol>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              void navigator.clipboard.writeText((codes ?? []).join('\n')).then(
                () => toast.success('Recovery codes copied'),
                () => toast.error('Could not copy. Download them instead.'),
              );
            }}
          >
            <Copy aria-hidden="true" />
            Copy
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              download(codes ?? []);
            }}
          >
            <Download aria-hidden="true" />
            Download .txt
          </Button>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            checked={saved}
            onChange={(event) => {
              setSaved(event.target.checked);
            }}
          />
          I&apos;ve saved these codes somewhere safe
        </label>
        <DialogFooter>
          <Button type="button" disabled={!saved} onClick={close}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
