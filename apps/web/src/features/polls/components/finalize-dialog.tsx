import * as React from 'react';
import { useNavigate } from 'react-router-dom';

import type { PollDetail, PollOptionView } from '@scheduler/shared';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  toast,
} from '@scheduler/ui';

import { FormAlert } from '../../../components/form-field.tsx';
import { formErrorMessage } from '../../../lib/form-errors.ts';
import { useFinalizePoll } from '../api/polls.ts';

const ANSWER: Record<string, string> = { YES: 'yes', IF_NEEDED: 'if needed', NO: 'no' };

interface FinalizeDialogProps {
  poll: PollDetail;
  option: PollOptionView;
  /** The option's time, as the grid shows it. */
  label: string;
  onClose: () => void;
}

/**
 * "Book this time" (M5): attendees preselected per D5 (Yes and If needed); everyone else who
 * voted gets a "time chosen" email. Opens the booking once it exists.
 */
export function FinalizeDialog({ poll, option, label, onClose }: FinalizeDialogProps) {
  const navigate = useNavigate();
  const finalize = useFinalizePoll(poll.id);
  const [chosen, setChosen] = React.useState<ReadonlySet<string>>(
    () =>
      new Set(
        poll.voters
          .filter((voter) => ['YES', 'IF_NEEDED'].includes(voter.choices[option.id] ?? ''))
          .map((voter) => voter.id),
      ),
  );
  const others = poll.voters.length - chosen.size;

  const toggle = (id: string) => {
    setChosen((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const confirm = () => {
    finalize.mutate(
      {
        optionId: option.id,
        attendeeVoterIds: poll.voters
          .filter((voter) => chosen.has(voter.id))
          .map((voter) => voter.id),
      },
      {
        onSuccess: (result) => {
          toast.success('Booked. Everyone on the poll is being told.');
          void navigate(`/app/bookings?booking=${encodeURIComponent(result.booking.uid)}`);
        },
      },
    );
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{`Book ${label}?`}</DialogTitle>
          <DialogDescription>
            The first person ticked is the main invitee; the others join as guests. Everyone gets
            the normal booking emails.
          </DialogDescription>
        </DialogHeader>
        <FormAlert message={finalize.isError ? formErrorMessage(finalize.error) : undefined} />
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Attendees</legend>
          <ul className="space-y-1.5">
            {poll.voters.map((voter) => {
              const id = `attendee-${voter.id}`;
              const answer = voter.choices[option.id];
              return (
                <li key={voter.id} className="flex items-center gap-2">
                  <input
                    id={id}
                    type="checkbox"
                    className="h-4 w-4"
                    checked={chosen.has(voter.id)}
                    onChange={() => {
                      toggle(voter.id);
                    }}
                  />
                  <label htmlFor={id} className="text-sm">
                    {voter.name}
                    <span className="text-muted-foreground">
                      {` (${answer === undefined ? 'no answer' : (ANSWER[answer] ?? answer)})`}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        </fieldset>
        <p className="text-sm text-muted-foreground">
          {`${String(chosen.size)} ${chosen.size === 1 ? 'person gets' : 'people get'} the invitation; ${String(others)} other ${others === 1 ? 'voter gets' : 'voters get'} a “time chosen” email.`}
        </p>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Not yet
          </Button>
          <Button
            type="button"
            disabled={chosen.size === 0 || finalize.isPending}
            onClick={confirm}
          >
            Book this time
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
