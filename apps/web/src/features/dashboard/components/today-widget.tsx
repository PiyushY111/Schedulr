import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  CalendarCheck,
  CalendarOff,
  CircleSlash,
  Hourglass,
  Send,
  Sparkles,
  Video,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import * as React from 'react';

import type { CalendarBookingItem, CalendarItem, Me } from '@scheduler/shared';
import { Button, Skeleton } from '@scheduler/ui';

import { FormAlert } from '../../../components/form-field.tsx';
import { formErrorMessage } from '../../../lib/form-errors.ts';
import { fromIsoUtc, MINUTE_MS, parseZone } from '../../../lib/time.ts';
import { useSecondsUntil } from '../../../lib/use-seconds-until.ts';
import { safeHttpUrl } from '../../booking/lib/calendar-links.ts';
import { calendarTodayQuery } from '../../owner-calendar/api/calendar.ts';
import { itemLabel, itemTitle, timeRange } from '../../owner-calendar/lib/labels.ts';
import type { DisplayFormat } from '../../owner-calendar/lib/labels.ts';
import { QuickShareDialog } from '../../share-snippets/components/quick-share-dialog.tsx';

/** Join opens this long before the start (the API's `joinable` rule, kept live here). */
export const JOIN_EARLY_MS = 10 * MINUTE_MS;
const SECONDS_PER_MINUTE = 60;

function countdown(seconds: number): string {
  if (seconds <= 0) return 'Now';
  if (seconds < SECONDS_PER_MINUTE) return `In ${String(seconds)} s`;
  const minutes = Math.ceil(seconds / SECONDS_PER_MINUTE);
  if (minutes < 60) return `In ${String(minutes)} min`;
  const hours = Math.floor(minutes / 60);
  return `In ${String(hours)} h ${String(minutes % 60)} min`;
}

/** What kind of time an agenda row is, in words and an icon: never colour alone. */
function kindOf(item: CalendarItem): { label: string; Icon: LucideIcon } {
  switch (item.kind) {
    case 'booking':
      if (item.needsAttention !== null) return { label: 'Needs attention', Icon: AlertTriangle };
      if (item.status === 'PENDING') return { label: 'Pending', Icon: Hourglass };
      return { label: 'Meeting', Icon: CalendarCheck };
    case 'busy':
      return { label: `Busy in ${item.calendarName}`, Icon: CircleSlash };
    case 'block':
      return { label: 'Blocked', Icon: CircleSlash };
    case 'focus':
      return { label: 'Focus time', Icon: Sparkles };
    case 'holiday':
    case 'vacation':
      return { label: 'Day off', Icon: CalendarOff };
  }
}

function NextMeeting({ meeting, format }: { meeting: CalendarBookingItem; format: DisplayFormat }) {
  const start = fromIsoUtc(meeting.startUtc);
  const untilStart = useSecondsUntil(start);
  // Ticks to 0 at "start − 10 min": from then on the meeting can be joined (until it ends).
  const untilJoinable = useSecondsUntil(start - JOIN_EARLY_MS);
  const url = safeHttpUrl(meeting.meetingUrl ?? meeting.location.href);
  const joinable = untilJoinable === 0;
  return (
    <div className="app-blue-panel flex flex-wrap items-center justify-between gap-4 rounded-xl p-5">
      <div className="min-w-0 space-y-1">
        <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">
          Next meeting
          <span className="rounded-full bg-card px-2.5 py-0.5 text-xs font-semibold text-primary">
            {countdown(untilStart)}
          </span>
        </p>
        <p className="text-lg font-bold tracking-tight">{meeting.title}</p>
        <p className="text-sm text-muted-foreground">
          {timeRange(meeting.startUtc, meeting.endUtc, format)}, {meeting.location.label}
        </p>
      </div>
      {url !== undefined &&
        (joinable ? (
          <Button asChild>
            <a href={url} target="_blank" rel="noopener noreferrer">
              <Video className="h-4 w-4" aria-hidden="true" />
              Join
            </a>
          </Button>
        ) : (
          <div className="flex flex-col items-start gap-1 sm:items-end">
            <Button disabled aria-describedby="join-hint">
              <Video className="h-4 w-4" aria-hidden="true" />
              Join
            </Button>
            <span id="join-hint" className="text-xs text-muted-foreground">
              Opens 10 minutes before
            </span>
          </div>
        ))}
    </div>
  );
}

function Agenda({ items, format }: { items: readonly CalendarItem[]; format: DisplayFormat }) {
  return (
    <ol className="divide-y" aria-label="Today's items">
      {items.map((item, index) => {
        const { label, Icon } = kindOf(item);
        const allDay = !('startUtc' in item) || (item.kind === 'busy' && item.isAllDay);
        const attention = item.kind === 'booking' && item.needsAttention !== null;
        return (
          <li
            key={'id' in item ? `${item.kind}-${item.id}` : `${item.kind}-${String(index)}`}
            aria-label={itemLabel(item, format)}
            className="grid grid-cols-[6.5rem_1fr] items-start gap-4 py-3 sm:grid-cols-[9rem_1fr]"
          >
            <span className="text-sm font-semibold tabular-nums">
              {allDay ? 'All day' : timeRange(item.startUtc, item.endUtc, format)}
            </span>
            <span className="min-w-0">
              <span className="block truncate font-semibold">{itemTitle(item)}</span>
              <span
                className={`mt-0.5 flex items-center gap-1.5 text-xs ${
                  attention ? 'font-semibold text-destructive' : 'text-muted-foreground'
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                {label}
              </span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** Phase 9 M9: today's agenda and the next meeting with a live Join button. */
export function TodayWidget({ me }: { me: Me }) {
  const today = useQuery(calendarTodayQuery);
  const [shareOpen, setShareOpen] = React.useState(false);
  const format: DisplayFormat = {
    zone: parseZone(me.timeZone),
    hour12: me.timeFormat === 'H12',
    locale: me.locale,
  };
  return (
    <section aria-labelledby="today-title" className="rounded-2xl border bg-card p-5 sm:p-6">
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 id="today-title" className="text-xl font-bold tracking-tight">
            Today
          </h2>
          <p className="text-sm text-muted-foreground">
            Meetings, busy time and blocks, in {me.timeZone.replace(/_/g, ' ')}.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setShareOpen(true);
          }}
        >
          <Send className="h-4 w-4" aria-hidden="true" />
          Share times
        </Button>
      </div>
      {today.isPending ? (
        <div className="space-y-3" role="status" aria-label="Loading today">
          <Skeleton className="h-24 w-full rounded-xl" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      ) : today.isError ? (
        <FormAlert message={formErrorMessage(today.error)} />
      ) : (
        <div className="space-y-4">
          {today.data.nextMeeting !== null && (
            <NextMeeting meeting={today.data.nextMeeting} format={format} />
          )}
          {today.data.items.length === 0 ? (
            <div className="rounded-xl border border-dashed px-5 py-8 text-center">
              <p className="font-semibold">Nothing on today.</p>
              <p className="mt-1 text-sm text-muted-foreground">
                A little less planning. Share a few times if someone is waiting to hear from you.
              </p>
            </div>
          ) : (
            <Agenda items={today.data.items} format={format} />
          )}
        </div>
      )}
      <QuickShareDialog open={shareOpen} onOpenChange={setShareOpen} />
    </section>
  );
}
