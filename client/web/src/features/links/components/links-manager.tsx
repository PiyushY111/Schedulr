import { useInfiniteQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import * as React from 'react';
import { useSearchParams } from 'react-router-dom';

import { LINK_STATES } from '@scheduler/shared';
import type { LinkState } from '@scheduler/shared';
import { Alert, Button, Skeleton, Tabs, TabsContent, TabsList, TabsTrigger } from '@scheduler/ui';

import { formErrorMessage } from '../../../lib/form-errors.ts';
import { PollBuilder } from '../../polls/components/poll-builder.tsx';
import { PollsList } from '../../polls/components/polls-list.tsx';
import { linksQuery } from '../api/links.ts';

import { CreateLinkDialog } from './create-link-dialog.tsx';
import { LinkRow } from './link-row.tsx';
import { OneOffDialog } from './one-off-dialog.tsx';

const TAB_LABELS: Record<LinkState, string> = {
  active: 'Active',
  used: 'Used',
  expired: 'Expired',
  revoked: 'Revoked',
};

const EMPTY: Record<LinkState, string> = {
  active: 'No active links. Create one to let a single person book once.',
  used: 'No link has been used yet.',
  expired: 'No expired links.',
  revoked: 'No revoked links.',
};

function LinksList({ state, eventTypeId }: { state: LinkState; eventTypeId: string | undefined }) {
  const list = useInfiniteQuery(linksQuery(state, eventTypeId));
  const links = list.data?.pages.flatMap((page) => page.items) ?? [];

  if (list.isPending) return <Skeleton className="h-24 w-full" />;
  if (list.isError) return <Alert variant="destructive">{formErrorMessage(list.error)}</Alert>;
  if (links.length === 0)
    return <p className="py-8 text-center text-muted-foreground">{EMPTY[state]}</p>;
  return (
    <div className="space-y-3">
      <ul aria-label="Links" className="space-y-3">
        {links.map((link) => (
          <LinkRow key={link.id} link={link} />
        ))}
      </ul>
      {list.hasNextPage && (
        <Button
          variant="outline"
          disabled={list.isFetchingNextPage}
          onClick={() => void list.fetchNextPage()}
        >
          Show more
        </Button>
      )}
    </div>
  );
}

const isState = (value: string | null): value is LinkState =>
  (LINK_STATES as readonly string[]).includes(value ?? '');

/**
 * `/app/links?tab=&eventTypeId=`: every single-use link, by state (Phase 11 M2). The tab and the
 * event filter live in the URL.
 */
export function LinksManager() {
  const [params, setParams] = useSearchParams();
  const [creating, setCreating] = React.useState(false);
  const [creatingOneOff, setCreatingOneOff] = React.useState(false);
  const [creatingPoll, setCreatingPoll] = React.useState(false);
  const tab = params.get('tab');
  const state: LinkState = isState(tab) ? tab : 'active';
  const eventTypeId = params.get('eventTypeId') ?? undefined;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Single-use links</h1>
          <p className="text-sm text-muted-foreground">
            Private links that book exactly once. Send each one to one person.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            onClick={() => {
              setCreatingPoll(true);
            }}
          >
            New poll
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              setCreatingOneOff(true);
            }}
          >
            New one-off meeting
          </Button>
          <Button
            onClick={() => {
              setCreating(true);
            }}
          >
            <Plus aria-hidden="true" />
            New link
          </Button>
        </div>
      </div>
      <Tabs
        value={state}
        onValueChange={(next) => {
          const updated = new URLSearchParams(params);
          updated.set('tab', next);
          setParams(updated, { replace: true });
        }}
      >
        <TabsList>
          {LINK_STATES.map((value) => (
            <TabsTrigger key={value} value={value}>
              {TAB_LABELS[value]}
            </TabsTrigger>
          ))}
        </TabsList>
        {LINK_STATES.map((value) => (
          <TabsContent key={value} value={value} className="pt-4">
            {value === state && <LinksList state={value} eventTypeId={eventTypeId} />}
          </TabsContent>
        ))}
      </Tabs>
      <CreateLinkDialog open={creating} onOpenChange={setCreating} eventTypeId={eventTypeId} />
      <section aria-labelledby="polls-heading" className="space-y-3 pt-4">
        <h2 id="polls-heading" className="text-lg font-semibold">
          Polls
        </h2>
        <PollsList />
      </section>
      <OneOffDialog open={creatingOneOff} onOpenChange={setCreatingOneOff} />
      <PollBuilder open={creatingPoll} onOpenChange={setCreatingPoll} />
    </div>
  );
}
