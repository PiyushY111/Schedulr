import { useQuery } from '@tanstack/react-query';
import * as React from 'react';
import { Link } from 'react-router-dom';

import { bestOptionIdOf, pollScoreOf } from '@scheduler/shared';
import type {
  PollChoice,
  PollDetail,
  PollOptionAvailability,
  PollOptionView,
} from '@scheduler/shared';
import { Badge, Button, cn } from '@scheduler/ui';

import type { IanaZone } from '../../../lib/time.ts';
import { pollAvailabilityQuery } from '../api/polls.ts';
import { pollTimeLabel } from '../poll-time.ts';

import { FinalizeDialog } from './finalize-dialog.tsx';

const MARK: Record<PollChoice, { symbol: string; label: string; className: string }> = {
  YES: { symbol: '✓', label: 'Yes', className: 'text-emerald-700 dark:text-emerald-400' },
  IF_NEEDED: { symbol: '~', label: 'If needed', className: 'text-amber-700 dark:text-amber-400' },
  NO: { symbol: '✗', label: 'No', className: 'text-muted-foreground' },
};

function Answer({ choice }: { choice: PollChoice | undefined }) {
  if (choice === undefined)
    return (
      <span className="text-muted-foreground">
        <span aria-hidden="true">–</span>
        <span className="sr-only">No answer</span>
      </span>
    );
  const mark = MARK[choice];
  return (
    <span className={cn('font-semibold', mark.className)}>
      <span aria-hidden="true">{mark.symbol}</span>
      <span className="sr-only">{mark.label}</span>
    </span>
  );
}

function Availability({ state }: { state: PollOptionAvailability | undefined }) {
  if (state === undefined) return <span className="text-xs text-muted-foreground">Checking…</span>;
  if (state.free)
    return <span className="text-xs text-emerald-700 dark:text-emerald-400">Still free</span>;
  return (
    <span className="text-xs text-destructive">
      {state.reason === 'past' ? 'Passed' : 'Now busy'}
    </span>
  );
}

interface PollResultsProps {
  poll: PollDetail;
  zone: IanaZone;
  hour12: boolean;
  locale: string;
}

/**
 * M5 results: voters × times with ✓ / ~ / ✗ (text for screen readers), counts and the score
 * (yes × 2 + if needed), the best time highlighted (ties: the earliest), whether each time is
 * still free right now, and "Finalize". Phones get the same data as one card per time.
 */
export function PollResults({ poll, zone, hour12, locale }: PollResultsProps) {
  const availability = useQuery({
    ...pollAvailabilityQuery(poll.id),
    enabled: poll.status === 'OPEN' || poll.status === 'CLOSED',
  });
  const [finalizing, setFinalizing] = React.useState<PollOptionView>();
  const best = bestOptionIdOf(poll.options);
  const stateOf = (id: string) => availability.data?.find((item) => item.optionId === id);
  const label = (option: PollOptionView) => pollTimeLabel(option.startUtc, zone, hour12, locale);
  const canFinalize = poll.status === 'OPEN' || poll.status === 'CLOSED';
  const finalizeButton = (option: PollOptionView) => (
    <Button
      type="button"
      size="sm"
      variant={option.id === best ? 'default' : 'outline'}
      aria-label={`Finalize ${label(option)}`}
      disabled={stateOf(option.id)?.free !== true}
      onClick={() => {
        setFinalizing(option);
      }}
    >
      Finalize
    </Button>
  );

  return (
    <>
      <div className="hidden overflow-x-auto md:block">
        <table aria-label="Results" className="w-full border-collapse text-sm">
          <thead>
            <tr>
              <th scope="col" className="p-2 text-left font-medium">
                Voter
              </th>
              {poll.options.map((option) => (
                <th
                  key={option.id}
                  scope="col"
                  className={cn(
                    'min-w-32 p-2 text-left font-medium',
                    option.id === best && 'bg-emerald-50 dark:bg-emerald-950/30',
                    option.id === poll.finalizedOptionId && 'bg-primary/10',
                  )}
                >
                  <span className="block">{label(option)}</span>
                  {option.id === best && <Badge className="mt-1">Best</Badge>}
                  {option.id === poll.finalizedOptionId && (
                    <Badge variant="secondary" className="mt-1">
                      Chosen
                    </Badge>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {poll.voters.map((voter) => (
              <tr key={voter.id} className="border-t">
                <th scope="row" className="p-2 text-left font-normal">
                  {voter.name}
                  {voter.votedAt === null && <span className="sr-only"> (has not voted)</span>}
                </th>
                {poll.options.map((option) => (
                  <td key={option.id} className="p-2">
                    <Answer choice={voter.choices[option.id]} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
          <tfoot className="border-t-2">
            <tr>
              <th scope="row" className="p-2 text-left font-medium">
                Yes / if needed
              </th>
              {poll.options.map((option) => (
                <td
                  key={option.id}
                  className="p-2"
                >{`${String(option.counts.yes)} / ${String(option.counts.ifNeeded)}`}</td>
              ))}
            </tr>
            <tr>
              <th scope="row" className="p-2 text-left font-medium">
                Score
              </th>
              {poll.options.map((option) => (
                <td key={option.id} className="p-2 font-semibold">
                  {String(pollScoreOf(option.counts))}
                </td>
              ))}
            </tr>
            {canFinalize && (
              <>
                <tr>
                  <th scope="row" className="p-2 text-left font-medium">
                    Right now
                  </th>
                  {poll.options.map((option) => (
                    <td key={option.id} className="p-2">
                      <Availability state={stateOf(option.id)} />
                    </td>
                  ))}
                </tr>
                <tr>
                  <th scope="row" className="p-2 text-left font-medium">
                    <span className="sr-only">Actions</span>
                  </th>
                  {poll.options.map((option) => (
                    <td key={option.id} className="p-2">
                      {finalizeButton(option)}
                    </td>
                  ))}
                </tr>
              </>
            )}
          </tfoot>
        </table>
      </div>

      <ul aria-label="Results by time" className="space-y-3 md:hidden">
        {poll.options.map((option) => (
          <li
            key={option.id}
            className={cn(
              'space-y-2 rounded-lg border p-3',
              option.id === best && 'border-emerald-600',
            )}
          >
            <div className="flex flex-wrap items-center gap-2">
              <p className="font-medium">{label(option)}</p>
              {option.id === best && <Badge>Best</Badge>}
            </div>
            <p className="text-sm text-muted-foreground">
              {`Score ${String(pollScoreOf(option.counts))} · ${String(option.counts.yes)} yes · ${String(option.counts.ifNeeded)} if needed`}
            </p>
            <ul className="flex flex-wrap gap-1.5">
              {poll.voters.map((voter) => (
                <li
                  key={voter.id}
                  className="flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs"
                >
                  <Answer choice={voter.choices[option.id]} />
                  {voter.name}
                </li>
              ))}
            </ul>
            {canFinalize && (
              <div className="flex items-center justify-between gap-2">
                <Availability state={stateOf(option.id)} />
                {finalizeButton(option)}
              </div>
            )}
          </li>
        ))}
      </ul>

      {poll.bookingUid !== null && (
        <Link
          to={`/app/bookings?booking=${encodeURIComponent(poll.bookingUid)}`}
          className="inline-block text-sm font-medium text-primary underline-offset-4 hover:underline"
        >
          Open the booking
        </Link>
      )}

      {finalizing !== undefined && (
        <FinalizeDialog
          poll={poll}
          option={finalizing}
          label={label(finalizing)}
          onClose={() => {
            setFinalizing(undefined);
          }}
        />
      )}
    </>
  );
}
