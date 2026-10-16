import { useSearchParams } from 'react-router-dom';

import { now } from '../../../lib/clock.ts';
import { detectBrowserZone, localDateOf, parseLocalDate, parseZone } from '../../../lib/time.ts';
import type { IanaZone } from '../../../lib/time.ts';

import { isCalendarView } from './range.ts';
import type { CalendarView } from './range.ts';
import { NARROW_SCREEN, useMediaQuery } from './use-media-query.ts';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const validDate = (value: string | null): string | null => {
  if (value === null || !ISO_DATE.test(value)) return null;
  try {
    return parseLocalDate(value);
  } catch {
    return null;
  }
};

export interface CalendarParams {
  view: CalendarView;
  /** Owner-local (display-zone) date the view is around. */
  date: string;
  /** `owner` (the account's zone) or `browser`. */
  zoneMode: 'owner' | 'browser';
  zone: IanaZone;
  set: (
    patch: Partial<{ view: CalendarView; date: string; zoneMode: 'owner' | 'browser' }>,
  ) => void;
}

/**
 * `/app/calendar?view=week&date=2027-03-08[&zone=browser]`: the URL is the state, so back and
 * forward move through what the owner looked at. Small screens default to the day view.
 */
export function useCalendarParams(ownerZone: string): CalendarParams {
  const [params, setParams] = useSearchParams();
  const narrow = useMediaQuery(NARROW_SCREEN);
  const zoneMode = params.get('zone') === 'browser' ? 'browser' : 'owner';
  const zone = zoneMode === 'browser' ? detectBrowserZone() : parseZone(ownerZone);
  const rawView = params.get('view');
  const view: CalendarView = isCalendarView(rawView) ? rawView : narrow ? 'day' : 'week';
  const date = validDate(params.get('date')) ?? localDateOf(now(), zone);

  const set: CalendarParams['set'] = (patch) => {
    const next = new URLSearchParams(params);
    if (patch.view !== undefined) next.set('view', patch.view);
    if (patch.date !== undefined) next.set('date', patch.date);
    if (patch.zoneMode !== undefined) {
      if (patch.zoneMode === 'browser') next.set('zone', 'browser');
      else next.delete('zone');
    }
    setParams(next);
  };

  return { view, date, zoneMode, zone, set };
}
