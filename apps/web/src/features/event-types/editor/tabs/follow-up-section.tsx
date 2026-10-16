import { Controller, useWatch } from 'react-hook-form';
import { Link } from 'react-router-dom';

import { DEFAULT_FOLLOW_UP, TEMPLATE_SLOTS } from '@scheduler/shared';
import { Label, Switch } from '@scheduler/ui';

import { TextField } from '../../../../components/form-field.tsx';
import { slotLabel, templateEditorPath } from '../../../notification-templates/lib/editor.ts';
import { UnitInput } from '../fields/unit-input.tsx';

import { settingsMessage } from './settings-form.ts';
import type { SettingsForm } from './settings-form.ts';

const FEEDBACK_CHOICES = [
  { mode: 'BUILTIN', label: 'The built-in feedback page (1–5 rating and a comment)' },
  { mode: 'EXTERNAL', label: 'My own feedback form' },
] as const;

/** Phase 10 M3: the post-meeting follow-up email and where its feedback link goes. */
export function FollowUpSection({ form }: { form: SettingsForm }) {
  const enabled = useWatch({ control: form.control, name: 'followUp.enabled' });
  const mode = useWatch({ control: form.control, name: 'followUp.feedback.mode' });
  return (
    <section aria-labelledby="follow-up-heading" className="space-y-4 border-t pt-6">
      <h2 id="follow-up-heading" className="text-sm font-medium">
        After the meeting
      </h2>
      <Controller
        control={form.control}
        name="followUp.enabled"
        render={({ field }) => (
          <div className="flex items-center gap-3">
            <Switch
              id="field-followUp-enabled"
              checked={field.value}
              onCheckedChange={field.onChange}
            />
            <Label htmlFor="field-followUp-enabled">Send a follow-up email</Label>
          </div>
        )}
      />
      {enabled && (
        <div className="space-y-4">
          <Controller
            control={form.control}
            name="followUp.offsetMin"
            render={({ field }) => (
              <UnitInput
                id="field-followUp-offsetMin"
                label="Send after the meeting"
                value={field.value}
                onChange={field.onChange}
                error={settingsMessage(form, 'followUp.offsetMin')}
                hint="From right at the end up to 7 days later. Skipped if the meeting was cancelled or nobody came."
              />
            )}
          />
          <Controller
            control={form.control}
            name="followUp.feedback"
            render={({ field }) => (
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">Feedback link</legend>
                {FEEDBACK_CHOICES.map((choice) => (
                  <label key={choice.mode} className="flex items-center gap-2 text-sm">
                    <input
                      type="radio"
                      name="followUp.feedback.mode"
                      checked={field.value.mode === choice.mode}
                      onChange={() => {
                        field.onChange(
                          choice.mode === 'BUILTIN'
                            ? DEFAULT_FOLLOW_UP.feedback
                            : { mode: 'EXTERNAL', url: '' },
                        );
                      }}
                    />
                    {choice.label}
                  </label>
                ))}
              </fieldset>
            )}
          />
          {mode === 'EXTERNAL' && (
            <TextField
              id="field-followUp-feedback-url"
              label="Feedback form link"
              type="url"
              placeholder="https://"
              error={settingsMessage(form, 'followUp.feedback.url')}
              hint="Must start with https://"
              {...form.register('followUp.feedback.url')}
            />
          )}
        </div>
      )}
    </section>
  );
}

/** Phase 10 M2: links to this event's own wording of each email (global wording otherwise). */
export function EventWordingSection({ eventTypeId }: { eventTypeId: string }) {
  return (
    <section aria-labelledby="event-wording-heading" className="space-y-3 border-t pt-6">
      <div>
        <h2 id="event-wording-heading" className="text-sm font-medium">
          Email wording for this event
        </h2>
        <p className="text-sm text-muted-foreground">
          Without its own version, this event uses your wording from Settings → Notifications (or
          the built-in emails).
        </p>
      </div>
      <ul className="grid gap-1 sm:grid-cols-2">
        {TEMPLATE_SLOTS.map((slot) => {
          const { title, audience } = slotLabel(slot);
          return (
            <li key={`${slot.trigger}/${slot.audience}`}>
              <Link
                to={templateEditorPath(slot, eventTypeId)}
                aria-label={`Edit wording: ${title}, ${audience.toLowerCase()}`}
                className="text-sm text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {title}
                <span className="text-muted-foreground"> · {audience}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
