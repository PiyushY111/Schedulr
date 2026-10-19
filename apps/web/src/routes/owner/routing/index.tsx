import { useQuery } from '@tanstack/react-query';
import { Route as RouteIcon } from 'lucide-react';
import * as React from 'react';
import { Link, useNavigate } from 'react-router-dom';

import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Skeleton,
} from '@scheduler/ui';

import { FormAlert, TextField } from '../../../components/form-field.tsx';
import { EmptyState, PageHeader } from '../../../components/page-header.tsx';
import { routingFormsQuery, useCreateRoutingForm } from '../../../features/routing/api.ts';
import { DEFAULT_TARGET, fieldIdFor } from '../../../features/routing/model.ts';
import { formErrorMessage } from '../../../lib/form-errors.ts';
import { useDocumentTitle } from '../../../lib/use-document-title.ts';

const slugOf = (title: string) => fieldIdFor(title, new Set()).slice(0, 60);

function CreateDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const navigate = useNavigate();
  const create = useCreateRoutingForm();
  const [title, setTitle] = React.useState('');
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New routing form</DialogTitle>
          <DialogDescription>
            Ask a few questions, then send each person to the right event, page or message.
          </DialogDescription>
        </DialogHeader>
        <FormAlert message={create.isError ? formErrorMessage(create.error) : undefined} />
        <TextField
          id="new-routing-title"
          label="Title"
          placeholder="Contact us"
          value={title}
          onChange={(event) => {
            setTitle(event.target.value);
          }}
        />
        <DialogFooter>
          <Button
            type="button"
            disabled={title.trim() === '' || create.isPending}
            onClick={() => {
              create.mutate(
                { title, slug: slugOf(title), fallback: DEFAULT_TARGET },
                {
                  onSuccess: (form) => {
                    onOpenChange(false);
                    void navigate(`/app/routing-forms/${form.id}`);
                  },
                },
              );
            }}
          >
            {create.isPending ? 'Creating…' : 'Create form'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** `/app/routing-forms` (Phase 13 M4, owner only). */
export function RoutingFormsPage() {
  useDocumentTitle('Routing forms');
  const forms = useQuery(routingFormsQuery);
  const [creating, setCreating] = React.useState(false);
  const newButton = (
    <Button
      type="button"
      onClick={() => {
        setCreating(true);
      }}
    >
      New form
    </Button>
  );
  return (
    <div className="space-y-6">
      <PageHeader
        title="Routing forms"
        description="Questions first, then the right meeting: route invitees by their answers."
        actions={newButton}
      />
      <CreateDialog open={creating} onOpenChange={setCreating} />
      {forms.isError && <FormAlert message={formErrorMessage(forms.error)} />}
      {forms.data === undefined ? (
        !forms.isError && (
          <div role="status" aria-label="Loading routing forms">
            <Skeleton className="h-24 w-full rounded-xl" />
          </div>
        )
      ) : forms.data.length === 0 ? (
        <EmptyState icon={<RouteIcon />} title="No routing forms yet" action={newButton}>
          Ask &quot;Sales or support?&quot; and send each answer to its own event.
        </EmptyState>
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {forms.data.map((form) => (
            <li key={form.id} className="flex flex-wrap items-center gap-3 p-4">
              <div className="min-w-0 flex-1">
                <Link
                  to={`/app/routing-forms/${form.id}`}
                  className="font-semibold underline-offset-4 hover:underline"
                >
                  {form.title}
                </Link>
                <p className="truncate text-sm text-muted-foreground">{form.publicUrl}</p>
              </div>
              {!form.active && <Badge variant="outline">Off</Badge>}
              <span className="text-sm text-muted-foreground">
                {form.ruleCount} rules · {form.submissionCount} submissions
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
