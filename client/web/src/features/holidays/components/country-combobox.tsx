import * as React from 'react';

import type { HolidayCountryOption } from '@scheduler/shared';
import { cn, Input, Label } from '@scheduler/ui';

interface CountryComboboxProps {
  id: string;
  label: string;
  countries: readonly HolidayCountryOption[];
  /** ISO code, or '' for none yet. */
  value: string;
  onChange: (code: string) => void;
}

const matches = (country: HolidayCountryOption, query: string) => {
  const needle = query.trim().toLowerCase();
  return (
    needle === '' ||
    country.name.toLowerCase().includes(needle) ||
    country.code.toLowerCase() === needle
  );
};

/**
 * Searchable country picker (ARIA 1.2 combobox, like the time zone picker): type a name or
 * code, arrows move, Enter picks, Escape closes.
 */
export function CountryCombobox({ id, label, countries, value, onChange }: CountryComboboxProps) {
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [active, setActive] = React.useState(0);
  const listId = `${id}-list`;
  const selected = countries.find((country) => country.code === value);
  const shown = React.useMemo(
    () => countries.filter((country) => matches(country, query)),
    [countries, query],
  );
  const activeCountry = open ? shown[active] : undefined;
  const optionId = (country: HolidayCountryOption) => `${id}-option-${country.code}`;

  const close = () => {
    setOpen(false);
    setQuery('');
    setActive(0);
  };
  const pick = (country: HolidayCountryOption) => {
    onChange(country.code);
    close();
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    const last = shown.length - 1;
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
    } else if (event.key === 'Enter' && activeCountry) {
      event.preventDefault();
      pick(activeCountry);
    } else if (event.key === 'Escape' && open) {
      // Close the list only; a second Escape closes the dialog.
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  };

  React.useEffect(() => {
    if (activeCountry)
      document.getElementById(optionId(activeCountry))?.scrollIntoView({ block: 'nearest' });
  });

  return (
    <div className="relative space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        role="combobox"
        autoComplete="off"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={activeCountry ? optionId(activeCountry) : undefined}
        value={open ? query : (selected?.name ?? '')}
        placeholder="Search countries"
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
        className="absolute z-50 mt-1 max-h-60 w-full overflow-y-auto rounded-md border bg-popover p-1 text-sm shadow-md"
      >
        {shown.length === 0 && (
          <li role="presentation" className="px-2 py-1.5 text-muted-foreground">
            No matching country
          </li>
        )}
        {shown.map((country) => (
          <li
            key={country.code}
            id={optionId(country)}
            role="option"
            aria-selected={country === activeCountry}
            className={cn(
              'flex cursor-pointer justify-between gap-3 rounded-sm px-2 py-1.5',
              country === activeCountry && 'bg-accent text-accent-foreground',
            )}
            // mousedown, not click: the input's blur would close the list first.
            onMouseDown={(event) => {
              event.preventDefault();
              pick(country);
            }}
          >
            <span>{country.name}</span>
            <span className="text-muted-foreground">{country.code}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
