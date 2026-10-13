import type { TemplateVariableView } from '@scheduler/shared';
import { Button } from '@scheduler/ui';

interface VariablePickerProps {
  variables: readonly TemplateVariableView[];
  onInsert: (name: string) => void;
}

/** One button per variable; inserts `{{ name }}` where the cursor was (subject or body). */
export function VariablePicker({ variables, onInsert }: VariablePickerProps) {
  const insertable = variables.filter((variable) => !variable.name.endsWith('.*'));
  return (
    <section aria-labelledby="variables-heading" className="space-y-2">
      <h3 id="variables-heading" className="text-sm font-medium">
        Variables
      </h3>
      <ul className="flex flex-wrap gap-1.5">
        {insertable.map((variable) => (
          <li key={variable.name}>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="font-mono text-xs"
              aria-label={`Insert ${variable.name}`}
              title={variable.description}
              onClick={() => {
                onInsert(variable.name);
              }}
            >
              {variable.name}
            </Button>
          </li>
        ))}
      </ul>
      {variables.some((variable) => variable.name.endsWith('.*')) && (
        <p className="text-xs text-muted-foreground">
          Answers to booking questions: <code>{'{{ booking.answers.<question> }}'}</code>, where the
          question is its label in lowercase with <code>_</code> between words.
        </p>
      )}
    </section>
  );
}
