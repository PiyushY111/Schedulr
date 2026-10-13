import { useQuery } from '@tanstack/react-query';
import * as React from 'react';

import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Input,
  Label,
  NativeSelect,
  toast,
} from '@scheduler/ui';

import { formErrorMessage } from '../../../lib/form-errors.ts';
import { testTemplatesQuery, useTestSend } from '../api.ts';
import { templateLabel } from '../lib/labels.ts';

/**
 * "Send test": one template with sample data, to the owner. Another address asks the owner to
 * confirm it is them first (the API answers REAUTH_REQUIRED; the client handles it).
 */
export function TestSendDialog() {
  const [open, setOpen] = React.useState(false);
  const [template, setTemplate] = React.useState('');
  const [to, setTo] = React.useState('');
  const templates = useQuery({ ...testTemplatesQuery, enabled: open });
  const send = useTestSend();
  const chosen = template !== '' ? template : (templates.data?.[0]?.key ?? '');

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline">Send test</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Send a test email</DialogTitle>
          <DialogDescription>
            Sample data, marked [Test] and left out of delivery stats.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            send.mutate(
              { template: chosen, ...(to.trim() === '' ? {} : { to: to.trim() }) },
              {
                onSuccess: (result) => {
                  toast.success(`Test email queued for ${result.to}`);
                  setOpen(false);
                },
                onError: (error) => toast.error(formErrorMessage(error)),
              },
            );
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="test-template">Template</Label>
            <NativeSelect
              id="test-template"
              value={chosen}
              onChange={(event) => {
                setTemplate(event.target.value);
              }}
            >
              {(templates.data ?? []).map((option) => (
                <option key={option.key} value={option.key}>
                  {templateLabel(option.key)}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="test-to">Send to</Label>
            <Input
              id="test-to"
              type="email"
              value={to}
              placeholder="Your own address"
              aria-describedby="test-to-hint"
              onChange={(event) => {
                setTo(event.target.value);
              }}
            />
            <p id="test-to-hint" className="text-xs text-muted-foreground">
              Leave empty to send it to yourself. Another address asks you to confirm it’s you.
            </p>
          </div>
          <DialogFooter>
            <Button type="submit" disabled={chosen === '' || send.isPending}>
              Send
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
