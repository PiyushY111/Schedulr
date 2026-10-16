import { useInfiniteQuery } from '@tanstack/react-query';
import * as React from 'react';

import { SUPPRESSION_REASONS } from '@scheduler/shared';
import type { SuppressionReasonValue, SuppressionView } from '@scheduler/shared';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Input,
  Label,
  NativeSelect,
  Skeleton,
  toast,
} from '@scheduler/ui';

import { FormAlert } from '../../../components/form-field.tsx';
import { formErrorMessage } from '../../../lib/form-errors.ts';
import { suppressionsQuery, useAddSuppression, useRemoveSuppression } from '../api.ts';
import { formatStamp } from '../lib/format.ts';
import type { Display } from '../lib/format.ts';
import { REASON_LABELS } from '../lib/labels.ts';

function AddForm() {
  const [email, setEmail] = React.useState('');
  const add = useAddSuppression();
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        add.mutate(email.trim(), {
          onSuccess: () => {
            toast.success(`${email.trim()} won’t get any more email`);
            setEmail('');
          },
          onError: (error) => toast.error(formErrorMessage(error)),
        });
      }}
    >
      <div className="space-y-1.5">
        <Label htmlFor="suppress-email">Email address</Label>
        <Input
          id="suppress-email"
          type="email"
          required
          value={email}
          className="w-72"
          onChange={(event) => {
            setEmail(event.target.value);
          }}
        />
      </div>
      <Button type="submit" disabled={add.isPending || email.trim() === ''}>
        Suppress
      </Button>
    </form>
  );
}

function RemoveDialog({
  target,
  onClose,
}: {
  target: SuppressionView | null;
  onClose: () => void;
}) {
  const remove = useRemoveSuppression();
  const complaint = target?.reason === 'COMPLAINT';
  return (
    <AlertDialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{`Remove the suppression of ${target?.email ?? ''}?`}</AlertDialogTitle>
          <AlertDialogDescription>
            {complaint
              ? 'This person marked your email as spam. Mailing them again can hurt delivery to everyone, and they may report you again. Only remove this if they asked you to.'
              : 'Email will be sent to this address again. If it still bounces, it is suppressed again.'}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            className={
              complaint
                ? 'bg-destructive text-destructive-foreground hover:bg-destructive/90'
                : undefined
            }
            onClick={() => {
              if (target === null) return;
              remove.mutate(
                { id: target.id, confirmComplaint: complaint },
                {
                  onSuccess: () => toast.success(`Removed the suppression of ${target.email}`),
                  onError: (error) => toast.error(formErrorMessage(error)),
                },
              );
            }}
          >
            {complaint ? 'Remove anyway' : 'Remove'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Email → Suppressions: addresses the system will not mail, with add and remove. */
export function SuppressionsView({ display }: { display: Display }) {
  const [reason, setReason] = React.useState<SuppressionReasonValue | ''>('');
  const [search, setSearch] = React.useState('');
  const [target, setTarget] = React.useState<SuppressionView | null>(null);
  const filters = {
    ...(reason === '' ? {} : { reason }),
    ...(search.trim() === '' ? {} : { q: search.trim() }),
  };
  const list = useInfiniteQuery(suppressionsQuery(filters));
  const rows = list.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <div className="space-y-6">
      <AddForm />
      <div className="flex flex-wrap gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="suppression-search">Search address</Label>
          <Input
            id="suppression-search"
            type="search"
            value={search}
            className="w-64"
            onChange={(event) => {
              setSearch(event.target.value);
            }}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="suppression-reason">Reason</Label>
          <NativeSelect
            id="suppression-reason"
            value={reason}
            onChange={(event) => {
              setReason(event.target.value as SuppressionReasonValue | '');
            }}
          >
            <option value="">Any reason</option>
            {SUPPRESSION_REASONS.map((value) => (
              <option key={value} value={value}>
                {REASON_LABELS[value]}
              </option>
            ))}
          </NativeSelect>
        </div>
      </div>
      {list.isError && <FormAlert message={formErrorMessage(list.error)} />}
      {list.data === undefined && !list.isError ? (
        <Skeleton className="h-40 w-full" aria-label="Loading suppressions" />
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No suppressed addresses.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table aria-label="Suppressed addresses" className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th scope="col" className="px-4 py-2 font-medium">
                  Address
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Reason
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Since
                </th>
                <th scope="col" className="px-4 py-2">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((row) => (
                <tr key={row.id}>
                  <td className="break-all px-4 py-3">{row.email}</td>
                  <td className="px-4 py-3">
                    {REASON_LABELS[row.reason]}
                    {row.scope === 'REMINDER' && (
                      <span className="block text-xs text-muted-foreground">Reminders only</span>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">
                    {formatStamp(row.createdAt, display)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Button
                      variant="outline"
                      size="sm"
                      aria-label={`Remove ${row.email}`}
                      onClick={() => {
                        setTarget(row);
                      }}
                    >
                      Remove
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {list.hasNextPage && (
        <Button
          variant="outline"
          disabled={list.isFetchingNextPage}
          onClick={() => {
            void list.fetchNextPage();
          }}
        >
          Load more
        </Button>
      )}
      <RemoveDialog
        target={target}
        onClose={() => {
          setTarget(null);
        }}
      />
    </div>
  );
}
