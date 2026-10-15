import { Plus, X } from 'lucide-react';

import { POLL_MAX_INVITEES } from '@scheduler/shared';
import { Button, Input, Label } from '@scheduler/ui';

export interface InviteRow {
  key: number;
  name: string;
  email: string;
}

interface InviteListProps {
  rows: InviteRow[];
  onChange: (rows: InviteRow[]) => void;
  onAdd: () => void;
  error: string | undefined;
}

/** Optional invitees: each gets an email with a personal link, so they vote as themselves. */
export function InviteList({ rows, onChange, onAdd, error }: InviteListProps) {
  const update = (key: number, patch: Partial<InviteRow>) => {
    onChange(rows.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  };

  return (
    <fieldset className="space-y-3">
      <legend className="text-sm font-medium">Invite people (optional)</legend>
      <p className="text-xs text-muted-foreground">
        Each person gets their own voting link by email. You can also share the poll link with
        anyone.
      </p>
      {rows.length > 0 && (
        <ul className="space-y-2">
          {rows.map((row, index) => {
            const n = String(index + 1);
            return (
              <li key={row.key} className="flex flex-wrap items-end gap-2">
                <div className="min-w-0 flex-1 space-y-1">
                  <Label htmlFor={`invitee-${n}-name`} className="text-xs">
                    Name
                  </Label>
                  <Input
                    id={`invitee-${n}-name`}
                    aria-label={`Invitee ${n} name`}
                    value={row.name}
                    onChange={(event) => {
                      update(row.key, { name: event.target.value });
                    }}
                  />
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <Label htmlFor={`invitee-${n}-email`} className="text-xs">
                    Email
                  </Label>
                  <Input
                    id={`invitee-${n}-email`}
                    type="email"
                    aria-label={`Invitee ${n} email`}
                    value={row.email}
                    onChange={(event) => {
                      update(row.key, { email: event.target.value });
                    }}
                  />
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove invitee ${n}`}
                  onClick={() => {
                    onChange(rows.filter((item) => item.key !== row.key));
                  }}
                >
                  <X aria-hidden="true" />
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={rows.length >= POLL_MAX_INVITEES}
        onClick={onAdd}
      >
        <Plus aria-hidden="true" />
        Add person
      </Button>
      {error && <p className="text-sm text-destructive">{error}</p>}
    </fieldset>
  );
}
