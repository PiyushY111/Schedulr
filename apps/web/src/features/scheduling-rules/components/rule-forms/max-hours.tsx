import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import type { FieldPath } from 'react-hook-form';
import type { z } from 'zod';

import { Label, NativeSelect } from '@scheduler/ui';

import { DEFAULT_RULES, durationLabel, RULE_TEXT } from '../../lib/rule-meta.ts';
import { useRuleCard } from '../../lib/use-rule-card.ts';
import { RULE_LIMITS, ruleSchemaFor } from '../../schemas/index.ts';
import { RuleCard } from '../rule-card.tsx';
import { RulePreview } from '../rule-preview.tsx';

import { configOf } from './types.ts';
import type { RuleFormProps } from './types.ts';

const TYPE = 'MAX_MEETING_HOURS_PER_DAY';
const schema = ruleSchemaFor(TYPE);
type Values = z.infer<typeof schema>;

const { min, max, step } = RULE_LIMITS.hoursPerDayMinutes;
/** 15 min … 24 h in 15-minute steps: the schema's grid, so a choice is always valid. */
const OPTIONS = Array.from({ length: (max - min) / step + 1 }, (_, index) => min + index * step);

export function MaxHoursForm({ rule, locale }: RuleFormProps) {
  const {
    register,
    handleSubmit,
    setError,
    watch,
    formState: { errors },
  } = useForm<Values>({
    resolver: zodResolver(schema),
    mode: 'onChange',
    defaultValues: { type: TYPE, config: configOf(rule, DEFAULT_RULES[TYPE].config) },
  });
  const parsed = schema.safeParse(watch());
  const current = parsed.success ? parsed.data : undefined;
  const card = useRuleCard({
    rule,
    setFieldError: (path, message) => {
      setError(path as FieldPath<Values>, { message });
    },
  });
  const text = RULE_TEXT[TYPE];
  const error = errors.config?.minutes?.message;
  return (
    <RuleCard
      id="rule-max-hours"
      title={text.title}
      description={text.description}
      active={rule?.active ?? false}
      onActiveChange={(on) => {
        card.setActive(on, () => current);
      }}
      toggling={card.toggling}
      alert={card.alert}
      onSubmit={(event) => void handleSubmit(card.save)(event)}
      saving={card.saving}
      submitLabel={rule === undefined ? 'Turn on' : 'Save'}
      preview={<RulePreview rule={current} locale={locale} />}
    >
      <div className="space-y-1.5">
        <Label htmlFor="rule-max-hours-minutes">Most time in meetings per day</Label>
        <NativeSelect
          id="rule-max-hours-minutes"
          className="w-40"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? 'rule-max-hours-minutes-error' : undefined}
          {...register('config.minutes', { valueAsNumber: true })}
        >
          {OPTIONS.map((minutes) => (
            <option key={minutes} value={minutes}>
              {durationLabel(minutes)}
            </option>
          ))}
        </NativeSelect>
        {error && (
          <p id="rule-max-hours-minutes-error" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
    </RuleCard>
  );
}
