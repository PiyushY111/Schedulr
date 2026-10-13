import { Link } from 'react-router-dom';

import type { NotificationPreferencesView } from '@scheduler/shared';
import { Label, NativeSelect, Switch } from '@scheduler/ui';

import { DIGEST_TIMES, isNightTime, WEEKDAYS } from '../lib/times.ts';

import { usePreferenceChange } from './use-preference-change.ts';

interface TimeSelectProps {
  id: string;
  value: string;
  onChange: (time: string) => void;
}

function TimeSelect({ id, value, onChange }: TimeSelectProps) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>Send at</Label>
      <NativeSelect
        id={id}
        value={value}
        className="w-32"
        aria-describedby={isNightTime(value) ? `${id}-night` : undefined}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      >
        {DIGEST_TIMES.map((time) => (
          <option key={time} value={time}>
            {time}
          </option>
        ))}
      </NativeSelect>
      {isNightTime(value) && (
        <p id={`${id}-night`} className="text-xs text-muted-foreground">
          On a daylight saving change day this hour may be skipped or repeated; the email then goes
          out once, up to an hour later.
        </p>
      )}
    </div>
  );
}

interface ToggleProps {
  id: string;
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

function Toggle({ id, label, checked, onChange }: ToggleProps) {
  return (
    <div className="flex items-center gap-3">
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
      <Label htmlFor={id}>{label}</Label>
    </div>
  );
}

function ZoneNote({ timeZone }: { timeZone: string }) {
  return (
    <p className="text-sm text-muted-foreground">
      Times are in {timeZone} (change it in{' '}
      <Link to="/app/settings/preferences" className="underline underline-offset-4">
        Preferences
      </Link>
      ).
    </p>
  );
}

/**
 * Settings → Notifications → Daily agenda and Weekly summary (Phase 10 M5): when each digest
 * email goes out, in the owner's zone. Changes save at once.
 */
export function DigestSettings({ preferences }: { preferences: NotificationPreferencesView }) {
  const change = usePreferenceChange(preferences);
  return (
    <>
      <section aria-labelledby="daily-agenda" className="space-y-3">
        <div>
          <h2 id="daily-agenda" className="text-xl font-semibold tracking-tight">
            Daily agenda
          </h2>
          <p className="text-sm text-muted-foreground">
            Each morning: today’s meetings, and bookings that need a look.
          </p>
        </div>
        <Toggle
          id="agenda-enabled"
          label="Send a daily agenda"
          checked={preferences.agendaEnabled}
          onChange={(agendaEnabled) => {
            change({ agendaEnabled });
          }}
        />
        {preferences.agendaEnabled && (
          <div className="space-y-3 pl-12">
            <TimeSelect
              id="agenda-time"
              value={preferences.agendaLocalTime}
              onChange={(agendaLocalTime) => {
                change({ agendaLocalTime });
              }}
            />
            <Toggle
              id="agenda-skip-empty"
              label="Skip days without meetings"
              checked={preferences.agendaSkipEmpty}
              onChange={(agendaSkipEmpty) => {
                change({ agendaSkipEmpty });
              }}
            />
          </div>
        )}
        <ZoneNote timeZone={preferences.timeZone} />
      </section>

      <section aria-labelledby="weekly-summary" className="space-y-3">
        <div>
          <h2 id="weekly-summary" className="text-xl font-semibold tracking-tight">
            Weekly summary
          </h2>
          <p className="text-sm text-muted-foreground">
            Last week in numbers (meetings, cancellations, no-shows, hours) and the week ahead.
          </p>
        </div>
        <Toggle
          id="weekly-enabled"
          label="Send a weekly summary"
          checked={preferences.weeklyEnabled}
          onChange={(weeklyEnabled) => {
            change({ weeklyEnabled });
          }}
        />
        {preferences.weeklyEnabled && (
          <div className="flex flex-wrap gap-4 pl-12">
            <div className="space-y-1.5">
              <Label htmlFor="weekly-weekday">Day</Label>
              <NativeSelect
                id="weekly-weekday"
                value={String(preferences.weeklyWeekday)}
                className="w-40"
                onChange={(event) => {
                  change({ weeklyWeekday: Number(event.target.value) });
                }}
              >
                {WEEKDAYS.map((day) => (
                  <option key={day.value} value={day.value}>
                    {day.label}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <TimeSelect
              id="weekly-time"
              value={preferences.weeklyLocalTime}
              onChange={(weeklyLocalTime) => {
                change({ weeklyLocalTime });
              }}
            />
          </div>
        )}
        <ZoneNote timeZone={preferences.timeZone} />
      </section>
    </>
  );
}
