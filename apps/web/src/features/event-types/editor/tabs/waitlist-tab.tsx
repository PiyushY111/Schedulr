import { useQuery } from '@tanstack/react-query';

import type { WaitlistEntryView } from '@scheduler/shared';
import { Badge, Button, Skeleton, toast } from '@scheduler/ui';

import { formErrorMessage } from '../../../../lib/form-errors.ts';
import { parseZone } from '../../../../lib/time.ts';
import { longDate } from '../../../availability/lib/calendar.ts';
import { browserLocale } from '../../../booking/lib/format.ts';
import { describeWhen } from '../../../booking/lib/when.ts';
import { eventWaitlistQuery, useOfferNow, useRemoveWaitlistEntry } from '../../../waitlist/api.ts';

const STATUS: Record<WaitlistEntryView['status'], string> = {
  WAITING: 'Waiting',
  OFFERED: 'Offered',
  CLAIMED: 'Booked',
  EXPIRED: 'Offer ran out',
  LEFT: 'Left',
};

const live = (entry: WaitlistEntryView) => entry.status === 'WAITING' || entry.status === 'OFFERED';

/**
 * Phase 13 M6: who waits for this event's full times, in line order per time; remove someone,
 * or offer a free time to them now.
 */
export function WaitlistTab({ eventTypeId }: { eventTypeId: string }) {
  const entries = useQuery(eventWaitlistQuery(eventTypeId));
  const remove = useRemoveWaitlistEntry(eventTypeId);
  const offer = useOfferNow(eventTypeId);
  const locale = browserLocale();

  if (entries.isPending) return <Skeleton className="h-40 w-full" />;
  if (entries.isError)
    return <p className="text-sm text-destructive">{formErrorMessage(entries.error)}</p>;
  const shown = entries.data.filter(live);
  if (shown.length === 0)
    return (
      <p className="text-sm text-muted-foreground">
        Nobody is waiting. Turn the waitlist on in Invitee options to let people wait for full
        times.
      </p>
    );

  const whenOf = (entry: WaitlistEntryView) => {
    const zone = parseZone(entry.timeZone);
    if (entry.target.type === 'DAY') return `Any time on ${longDate(entry.target.date, locale)}`;
    const at = describeWhen(entry.target.startUtc, entry.target.endUtc, zone, false, locale);
    return `${at.day}, ${at.time}`;
  };

  return (
    <table className="w-full text-sm">
      <caption className="sr-only">People on the waitlist</caption>
      <thead>
        <tr className="text-left text-muted-foreground">
          <th scope="col" className="py-2 pr-2 font-medium">
            Waiting for
          </th>
          <th scope="col" className="py-2 pr-2 font-medium">
            #
          </th>
          <th scope="col" className="py-2 pr-2 font-medium">
            Who
          </th>
          <th scope="col" className="py-2 pr-2 font-medium">
            Status
          </th>
          <th scope="col" className="py-2 font-medium">
            <span className="sr-only">Actions</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {shown.map((entry) => (
          <tr key={entry.id} className="border-t align-top">
            <td className="py-2 pr-2">{whenOf(entry)}</td>
            <td className="py-2 pr-2">{entry.position}</td>
            <td className="py-2 pr-2">
              {entry.name}
              <span className="block break-all text-muted-foreground">{entry.email}</span>
            </td>
            <td className="py-2 pr-2">
              <Badge variant={entry.status === 'OFFERED' ? 'default' : 'secondary'}>
                {STATUS[entry.status]}
              </Badge>
            </td>
            <td className="space-x-1 py-2 text-right whitespace-nowrap">
              {entry.status === 'WAITING' && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={offer.isPending}
                  aria-label={`Offer a free time to ${entry.name} now`}
                  onClick={() => {
                    offer.mutate(entry.id, {
                      onSuccess: () => {
                        toast.success(`Offer on its way to ${entry.name}.`);
                      },
                      onError: (error) => {
                        toast.error(formErrorMessage(error));
                      },
                    });
                  }}
                >
                  Offer now
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={remove.isPending}
                aria-label={`Remove ${entry.name} from the waitlist`}
                onClick={() => {
                  remove.mutate(entry.id, {
                    onError: (error) => {
                      toast.error(formErrorMessage(error));
                    },
                  });
                }}
              >
                Remove
              </Button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
