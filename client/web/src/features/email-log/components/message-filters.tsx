import * as React from 'react';

import { EMAIL_CATEGORY_VALUES, EMAIL_STATUS_VALUES } from '@scheduler/shared';
import { Button, Input, Label, NativeSelect } from '@scheduler/ui';

import { CATEGORY_LABELS, STATUS_LABELS } from '../lib/labels.ts';
import type { MessageParamKey } from '../use-message-params.ts';

const SEARCH_DEBOUNCE_MS = 300;

interface MessageFiltersProps {
  raw: Record<MessageParamKey, string>;
  set: (patch: Partial<Record<MessageParamKey, string | undefined>>, replace?: boolean) => void;
}

/** Status, kind, search, domain and dates; every change goes to the URL. */
export function MessageFilters({ raw, set }: MessageFiltersProps) {
  const [search, setSearch] = React.useState(raw.q);
  const [domain, setDomain] = React.useState(raw.domain);

  // Typing replaces the history entry once it settles (no entry per keystroke).
  React.useEffect(() => {
    if (search === raw.q) return undefined;
    const timer = setTimeout(() => {
      set({ q: search }, true);
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [search, raw.q, set]);

  React.useEffect(() => {
    if (domain === raw.domain) return undefined;
    const timer = setTimeout(() => {
      set({ domain }, true);
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [domain, raw.domain, set]);

  const filtered = Object.values(raw).some((value) => value !== '');

  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
      <div className="space-y-1.5 lg:col-span-2">
        <Label htmlFor="log-search">Search</Label>
        <Input
          id="log-search"
          type="search"
          value={search}
          placeholder="Recipient or subject (3+ characters)"
          onChange={(event) => {
            setSearch(event.target.value);
          }}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="log-status">Status</Label>
        <NativeSelect
          id="log-status"
          value={raw.status}
          onChange={(event) => {
            set({ status: event.target.value });
          }}
        >
          <option value="">Any status</option>
          {EMAIL_STATUS_VALUES.map((status) => (
            <option key={status} value={status}>
              {STATUS_LABELS[status]}
            </option>
          ))}
        </NativeSelect>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="log-category">Kind</Label>
        <NativeSelect
          id="log-category"
          value={raw.category}
          onChange={(event) => {
            set({ category: event.target.value });
          }}
        >
          <option value="">Any kind</option>
          {EMAIL_CATEGORY_VALUES.map((category) => (
            <option key={category} value={category}>
              {CATEGORY_LABELS[category]}
            </option>
          ))}
        </NativeSelect>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="log-from">From</Label>
        <Input
          id="log-from"
          type="date"
          value={raw.from}
          onChange={(event) => {
            set({ from: event.target.value });
          }}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="log-to">To</Label>
        <Input
          id="log-to"
          type="date"
          value={raw.to}
          onChange={(event) => {
            set({ to: event.target.value });
          }}
        />
      </div>
      <div className="space-y-1.5 lg:col-span-2">
        <Label htmlFor="log-domain">Recipient domain</Label>
        <Input
          id="log-domain"
          value={domain}
          placeholder="e.g. gmail.com"
          onChange={(event) => {
            setDomain(event.target.value);
          }}
        />
      </div>
      {filtered && (
        <div className="flex items-end">
          <Button
            variant="ghost"
            onClick={() => {
              setSearch('');
              setDomain('');
              set({
                status: undefined,
                category: undefined,
                q: undefined,
                domain: undefined,
                from: undefined,
                to: undefined,
                bookingId: undefined,
              });
            }}
          >
            Clear filters
          </Button>
        </div>
      )}
    </div>
  );
}
