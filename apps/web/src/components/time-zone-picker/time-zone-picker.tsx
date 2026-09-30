import * as React from 'react';

import { cn, Input, Label } from '@scheduler/ui';

import { filterZones, useZoneOptions } from './use-zone-options.ts';
import type { SearchableZone } from './use-zone-options.ts';

interface TimeZonePickerProps {
  id: string;
  label: string;
  value: string;
  onChange: (zone: string) => void;
  className?: string;
}

const display = (zone: SearchableZone | undefined, value: string) =>
  zone ? `${zone.zone} (${zone.offsetLabel})` : value;

/** Consecutive runs of one region, for the group headings. */
function byRegion(zones: readonly SearchableZone[]): { region: string; zones: SearchableZone[] }[] {
  const groups: { region: string; zones: SearchableZone[] }[] = [];
  for (const zone of zones) {
    const last = groups.at(-1);
    if (last?.region === zone.region) last.zones.push(zone);
    else groups.push({ region: zone.region, zones: [zone] });
  }
  return groups;
}

/**
 * Searchable time zone combobox (ARIA 1.2 pattern): type to filter by city, zone, offset
 * (`+05:30`) or a common name (`india`); arrows move, Enter picks, Escape closes.
 */
export function TimeZonePicker({ id, label, value, onChange, className }: TimeZonePickerProps) {
  const zones = useZoneOptions();
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [active, setActive] = React.useState(0);
  const listId = `${id}-list`;
  const selected = zones.find((zone) => zone.zone === value);
  // Sorted by region so groups are contiguous; within a region, by offset then name.
  const matches = React.useMemo(
    () =>
      filterZones(zones, query).sort(
        (a, b) =>
          a.region.localeCompare(b.region) ||
          a.offsetMinutes - b.offsetMinutes ||
          a.zone.localeCompare(b.zone),
      ),
    [zones, query],
  );
  const optionId = (zone: SearchableZone) => `${id}-option-${zone.zone.replaceAll('/', '-')}`;
  const activeZone = open ? matches[active] : undefined;

  const close = () => {
    setOpen(false);
    setQuery('');
    setActive(0);
  };
  const pick = (zone: SearchableZone) => {
    onChange(zone.zone);
    close();
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    const last = matches.length - 1;
    const moves: Record<string, () => number> = {
      ArrowDown: () => (open ? Math.min(active + 1, last) : 0),
      ArrowUp: () => Math.max(active - 1, 0),
      Home: () => 0,
      End: () => Math.max(last, 0),
    };
    const move = moves[event.key];
    if (move) {
      event.preventDefault();
      setOpen(true);
      setActive(move());
    } else if (event.key === 'Enter' && activeZone) {
      event.preventDefault();
      pick(activeZone);
    } else if (event.key === 'Escape' && open) {
      event.preventDefault();
      close();
    }
  };

  // Keep the active option in view while the arrows move through a long list.
  React.useEffect(() => {
    if (activeZone)
      document.getElementById(optionId(activeZone))?.scrollIntoView({ block: 'nearest' });
  });

  return (
    <div className={cn('relative space-y-1.5', className)}>
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        role="combobox"
        autoComplete="off"
        spellCheck={false}
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={activeZone ? optionId(activeZone) : undefined}
        value={open ? query : display(selected, value)}
        placeholder="Search city, zone or offset"
        onFocus={(event) => {
          event.currentTarget.select();
        }}
        onChange={(event) => {
          setQuery(event.target.value);
          setActive(0);
          setOpen(true);
        }}
        onKeyDown={onKeyDown}
        onBlur={close}
      />
      <ul
        id={listId}
        role="listbox"
        aria-label={label}
        hidden={!open}
        className="absolute z-20 mt-1 max-h-72 w-full overflow-y-auto rounded-md border bg-popover p-1 text-sm shadow-md"
      >
        {matches.length === 0 && (
          <li role="presentation" className="px-2 py-1.5 text-muted-foreground">
            No matching time zone
          </li>
        )}
        {byRegion(matches).map((group) => (
          <li key={group.region} role="presentation">
            <ul role="group" aria-label={group.region}>
              <li
                role="presentation"
                className="px-2 pt-2 text-xs font-semibold text-muted-foreground"
                aria-hidden="true"
              >
                {group.region}
              </li>
              {group.zones.map((zone) => (
                <li
                  key={zone.zone}
                  id={optionId(zone)}
                  role="option"
                  aria-selected={zone === activeZone}
                  className={cn(
                    'flex cursor-pointer justify-between gap-3 rounded-sm px-2 py-1.5',
                    zone === activeZone && 'bg-accent text-accent-foreground',
                  )}
                  // mousedown, not click: the input's blur would close the list first.
                  onMouseDown={(event) => {
                    event.preventDefault();
                    pick(zone);
                  }}
                >
                  <span>{zone.label}</span>
                  <span className="text-muted-foreground">{zone.offsetLabel}</span>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </div>
  );
}
