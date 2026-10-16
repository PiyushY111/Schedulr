import { useQuery } from '@tanstack/react-query';
import { Send, Video } from 'lucide-react';
import * as React from 'react';

import type { CalendarBookingItem, Me } from '@scheduler/shared';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Skeleton,
} from '@scheduler/ui';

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

function NextMeeting({ meeting, format }: { meeting: CalendarBookingItem; format: DisplayFormat }) {
  const start = fromIsoUtc(meeting.startUtc);
  const untilStart = useSecondsUntil(start);
  // Ticks to 0 at "start − 10 min": from then on the meeting can be joined (until it ends).
  const untilJoinable = useSecondsUntil(start - JOIN_EARLY_MS);
  const url = safeHttpUrl(meeting.meetingUrl ?? meeting.location.href);
  const joinable = untilJoinable === 0;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-primary/5 p-4">
      <div>
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
          Next meeting · {countdown(untilStart)}
        </p>
        <p className="font-semibold">{meeting.title}</p>
        <p className="text-sm text-muted-foreground">
          {timeRange(meeting.startUtc, meeting.endUtc, format)} · {meeting.location.label}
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
          <Button disabled aria-describedby="join-hint">
            <Video className="h-4 w-4" aria-hidden="true" />
            Join
            <span id="join-hint" className="sr-only">
              Opens 10 minutes before the start
            </span>
          </Button>
        ))}
    </div>
  );
}

/** Phase 9 M9: today's items and the next meeting with a live Join button. */
export function TodayWidget({ me }: { me: Me }) {
  const today = useQuery(calendarTodayQuery);
  const [shareOpen, setShareOpen] = React.useState(false);
  const format: DisplayFormat = {
    zone: parseZone(me.timeZone),
    hour12: me.timeFormat === 'H12',
    locale: me.locale,
  };
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
        <div className="space-y-1.5">
          <CardTitle>Today</CardTitle>
          <CardDescription>Your meetings, busy time and blocks for today.</CardDescription>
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
      </CardHeader>
      <CardContent className="space-y-4">
        {today.isPending ? (
          <Skeleton className="h-24 w-full" aria-label="Loading today" />
        ) : today.isError ? (
          <FormAlert message={formErrorMessage(today.error)} />
        ) : (
          <>
            {today.data.nextMeeting !== null && (
              <NextMeeting meeting={today.data.nextMeeting} format={format} />
            )}
            {today.data.items.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nothing on today.</p>
            ) : (
              <ul className="divide-y text-sm" aria-label="Today's items">
                {today.data.items.map((item, index) => (
                  <li
                    key={'id' in item ? `${item.kind}-${item.id}` : `${item.kind}-${String(index)}`}
                    aria-label={itemLabel(item, format)}
                    className="flex items-center justify-between gap-3 py-2"
                  >
                    <span className="font-medium">{itemTitle(item)}</span>
                    <span className="text-muted-foreground">
                      {'startUtc' in item && !(item.kind === 'busy' && item.isAllDay)
                        ? timeRange(item.startUtc, item.endUtc, format)
                        : 'All day'}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </CardContent>
      <QuickShareDialog open={shareOpen} onOpenChange={setShareOpen} />
    </Card>
  );
}
