import { POLL_CHOICES } from '@scheduler/shared';
import type { PollChoice } from '@scheduler/shared';
import { cn } from '@scheduler/ui';

const LABELS: Record<PollChoice, string> = { YES: 'Yes', IF_NEEDED: 'If needed', NO: 'No' };

const SELECTED: Record<PollChoice, string> = {
  YES: 'peer-checked:border-emerald-600 peer-checked:bg-emerald-600 peer-checked:text-white',
  IF_NEEDED: 'peer-checked:border-amber-500 peer-checked:bg-amber-500 peer-checked:text-black',
  NO: 'peer-checked:border-muted-foreground peer-checked:bg-muted-foreground peer-checked:text-white',
};

interface ChoiceGroupProps {
  /** Unique per option: the radio group's name. */
  name: string;
  /** What is being answered (the option's day and time), the group's accessible name. */
  label: string;
  value: PollChoice | undefined;
  onChange: (choice: PollChoice) => void;
  disabled?: boolean;
}

/**
 * Yes / If needed / No as a segmented control. Native radios: one tab stop per group, arrow
 * keys move and select, and screen readers announce "radio, 1 of 3".
 */
export function ChoiceGroup({ name, label, value, onChange, disabled = false }: ChoiceGroupProps) {
  return (
    <fieldset className="min-w-0" disabled={disabled}>
      <legend className="sr-only">{label}</legend>
      <div className="inline-flex w-full rounded-md border p-0.5 sm:w-auto">
        {POLL_CHOICES.map((choice) => {
          const id = `${name}-${choice}`;
          return (
            <span key={choice} className="flex-1 sm:flex-none">
              <input
                id={id}
                type="radio"
                name={name}
                value={choice}
                checked={value === choice}
                onChange={() => {
                  onChange(choice);
                }}
                className="peer sr-only"
              />
              <label
                htmlFor={id}
                className={cn(
                  'flex min-h-11 cursor-pointer items-center justify-center rounded px-3 text-sm font-medium transition-colors sm:min-h-9',
                  'border border-transparent hover:bg-accent',
                  'peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-1',
                  'peer-disabled:cursor-not-allowed peer-disabled:opacity-60',
                  SELECTED[choice],
                )}
              >
                {LABELS[choice]}
              </label>
            </span>
          );
        })}
      </div>
    </fieldset>
  );
}
