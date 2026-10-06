import { useQuery } from '@tanstack/react-query';
import * as React from 'react';

import { todayIn } from '@scheduler/shared';
import type { HolidayPreviewItem } from '@scheduler/shared';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Label,
  NativeSelect,
  Skeleton,
  toast,
} from '@scheduler/ui';

import { FormAlert } from '../../../components/form-field.tsx';
import { formErrorMessage } from '../../../lib/form-errors.ts';
import { longDate } from '../../availability/lib/calendar.ts';
import {
  holidayCountriesQueryOptions,
  holidayCountryQueryOptions,
  holidayPreviewQueryOptions,
  useImportHolidays,
  useRemoveHolidays,
} from '../api/holidays.ts';
import { defaultCountry } from '../lib/default-country.ts';

import { CountryCombobox } from './country-combobox.tsx';

interface HolidayImportDialogProps {
  /** The owner's zone: "this year" is theirs. */
  timeZone: string;
  locale: string;
}

const plural = (count: number, word: string) => `${String(count)} ${word}${count === 1 ? '' : 's'}`;

/** Why a holiday cannot be picked, or null when it can. */
function lockedReason(item: HolidayPreviewItem, today: string): string | null {
  if (item.keptManual) return 'You set this date yourself';
  if (item.date < today) return 'Already past';
  return null;
}

function HolidayList({
  items,
  today,
  locale,
  unchecked,
  onToggle,
}: {
  items: readonly HolidayPreviewItem[];
  today: string;
  locale: string;
  unchecked: ReadonlySet<string>;
  onToggle: (key: string, checked: boolean) => void;
}) {
  if (items.length === 0) {
    return <p className="text-sm text-muted-foreground">No public holidays for this year.</p>;
  }
  return (
    <fieldset className="max-h-72 space-y-1 overflow-y-auto rounded-md border p-2">
      <legend className="sr-only">Holidays to import</legend>
      {items.map((item) => {
        const locked = lockedReason(item, today);
        const id = `holiday-${item.key}`;
        return (
          <div key={item.key} className="flex items-center gap-3 rounded-sm px-1 py-1.5">
            <input
              id={id}
              type="checkbox"
              className="h-4 w-4"
              disabled={locked !== null}
              checked={locked === null && !unchecked.has(item.key)}
              onChange={(event) => {
                onToggle(item.key, event.target.checked);
              }}
            />
            <Label htmlFor={id} className="flex flex-1 flex-wrap items-center gap-x-2 font-normal">
              <span className="font-medium">{item.name}</span>
              <span className="text-muted-foreground">{longDate(item.date, locale)}</span>
            </Label>
            {item.imported && <Badge variant="secondary">Imported</Badge>}
            {locked !== null && <span className="text-xs text-muted-foreground">{locked}</span>}
          </div>
        );
      })}
    </fieldset>
  );
}

/**
 * Phase 9 M8: pick a country and year, untick holidays to skip, import. Holidays become
 * "unavailable" overrides on the default schedule; dates the owner changed are left alone.
 */
export function HolidayImportDialog({ timeZone, locale }: HolidayImportDialogProps) {
  const [open, setOpen] = React.useState(false);
  const today = todayIn(timeZone);
  const thisYear = Number(today.slice(0, 4));
  const countries = useQuery({ ...holidayCountriesQueryOptions, enabled: open });
  const saved = useQuery({ ...holidayCountryQueryOptions, enabled: open });
  const [picked, setPicked] = React.useState<string | undefined>(undefined);
  const [year, setYear] = React.useState(thisYear);
  // Keys the owner unticked, per country and year (a new list starts all ticked).
  const [unchecked, setUnchecked] = React.useState<{ list: string; keys: Set<string> }>({
    list: '',
    keys: new Set(),
  });
  const [confirmRemove, setConfirmRemove] = React.useState(false);
  const importHolidays = useImportHolidays();
  const removeHolidays = useRemoveHolidays();

  const country =
    picked ??
    (countries.data && saved.data
      ? defaultCountry(saved.data.country, countries.data, navigator.language)
      : '');
  const preview = useQuery({
    ...holidayPreviewQueryOptions(country, year),
    enabled: open && country !== '',
  });
  const list = `${country}:${String(year)}`;
  const skipped = unchecked.list === list ? unchecked.keys : new Set<string>();
  const countryName = countries.data?.find((option) => option.code === country)?.name ?? country;

  const items = preview.data ?? [];
  const selected = items.filter(
    (item) => lockedReason(item, today) === null && !skipped.has(item.key),
  );
  const imported = items.filter((item) => item.imported);

  const reset = () => {
    setPicked(undefined);
    setYear(thisYear);
    setUnchecked({ list: '', keys: new Set() });
    setConfirmRemove(false);
    importHolidays.reset();
    removeHolidays.reset();
  };

  const toggle = (key: string, checked: boolean) => {
    const keys = new Set(skipped);
    if (checked) keys.delete(key);
    else keys.add(key);
    setUnchecked({ list, keys });
  };

  const submit = () => {
    if (selected.length === 0) return;
    importHolidays.mutate(
      { country, year, keys: selected.map((item) => item.key) },
      {
        onSuccess: (result) => {
          toast.success(
            `Imported ${plural(result.imported, 'holiday')}${
              result.skipped > 0 ? ` (${plural(result.skipped, 'date')} left as they were)` : ''
            }`,
          );
          setOpen(false);
          reset();
        },
      },
    );
  };

  const remove = () => {
    removeHolidays.mutate(
      { country, year },
      {
        onSuccess: ({ deleted }) => {
          toast.success(`Removed ${plural(deleted, 'holiday')} for ${countryName} ${String(year)}`);
          setConfirmRemove(false);
        },
      },
    );
  };

  const error = importHolidays.error ?? removeHolidays.error ?? countries.error ?? preview.error;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) reset();
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline">Import public holidays</Button>
      </DialogTrigger>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Import public holidays</DialogTitle>
          <DialogDescription>
            Imported holidays close your booking page for the day. Dates you changed yourself stay
            as they are.
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <FormAlert message={error ? formErrorMessage(error) : undefined} />
          <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
            {countries.data ? (
              <CountryCombobox
                id="holiday-country"
                label="Country"
                countries={countries.data}
                value={country}
                onChange={(code) => {
                  setPicked(code);
                  setConfirmRemove(false);
                }}
              />
            ) : (
              <Skeleton className="h-16 w-full" aria-label="Loading countries" />
            )}
            <div className="space-y-1.5">
              <Label htmlFor="holiday-year">Year</Label>
              <NativeSelect
                id="holiday-year"
                value={String(year)}
                onChange={(event) => {
                  setYear(Number(event.target.value));
                  setConfirmRemove(false);
                }}
              >
                {[thisYear, thisYear + 1].map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </NativeSelect>
            </div>
          </div>

          {country === '' ? (
            <p className="text-sm text-muted-foreground">Choose a country to see its holidays.</p>
          ) : preview.isPending ? (
            <Skeleton className="h-40 w-full" aria-label="Loading holidays" />
          ) : (
            <HolidayList
              items={items}
              today={today}
              locale={locale}
              unchecked={skipped}
              onToggle={toggle}
            />
          )}

          {imported.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              {confirmRemove ? (
                <>
                  <span role="status">
                    Remove {plural(imported.length, 'imported holiday')} for {countryName}{' '}
                    {String(year)}?
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    disabled={removeHolidays.isPending}
                    onClick={remove}
                  >
                    Remove
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setConfirmRemove(false);
                    }}
                  >
                    Keep them
                  </Button>
                </>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setConfirmRemove(true);
                  }}
                >
                  Remove imported holidays for {countryName} {String(year)}
                </Button>
              )}
            </div>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setOpen(false);
                reset();
              }}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={selected.length === 0 || importHolidays.isPending}>
              {selected.length === 0 ? 'Import' : `Import ${plural(selected.length, 'holiday')}`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
