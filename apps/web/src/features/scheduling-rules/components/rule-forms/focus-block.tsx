import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useForm } from 'react-hook-form';
import type { FieldPath } from 'react-hook-form';
import type { z } from 'zod';

import { TextField } from '../../../../components/form-field.tsx';
import { TimeSelect } from '../../../availability/components/time-select.tsx';
import { DEFAULT_RULES, RULE_TEXT } from '../../lib/rule-meta.ts';
import { useRuleCard } from '../../lib/use-rule-card.ts';
import { RULE_LIMITS, ruleSchemaFor } from '../../schemas/index.ts';
import type { GlobalRuleView } from '../../schemas/index.ts';
import { RuleCard } from '../rule-card.tsx';
import { RulePreview } from '../rule-preview.tsx';
import { WeekdayPicker } from '../weekday-picker.tsx';

import { configOf } from './types.ts';
import type { RuleFormProps } from './types.ts';

const TYPE = 'FOCUS_BLOCK';
const schema = ruleSchemaFor(TYPE);
type Values = z.infer<typeof schema>;

interface FocusBlockFormProps extends RuleFormProps {
  /** Distinguishes the cards' ids (several focus blocks share the page). */
  idSuffix: string;
  /** A draft (not saved yet) leaves the list. */
  onDiscard?: () => void;
  onCreated?: (rule: GlobalRuleView) => void;
}

/** One focus block: weekdays and an owner-local time range (it may not cross midnight). */
export function FocusBlockForm({
  rule,
  locale,
  format,
  weekdays,
  idSuffix,
  onDiscard,
  onCreated,
}: FocusBlockFormProps) {
  const stored = configOf(rule, DEFAULT_RULES[TYPE].config);
  const {
    control,
    register,
    handleSubmit,
    setError,
    watch,
    formState: { errors },
  } = useForm<Values>({
    resolver: zodResolver(schema),
    mode: 'onChange',
    defaultValues: { type: TYPE, config: { ...stored, label: stored.label ?? '' } },
  });
  const parsed = schema.safeParse(watch());
  const current = parsed.success ? parsed.data : undefined;
  const card = useRuleCard({
    rule,
    setFieldError: (path, message) => {
      setError(path as FieldPath<Values>, { message });
    },
    ...(onCreated === undefined ? {} : { onCreated }),
  });
  const id = `rule-focus-${idSuffix}`;
  const label = watch('config.label')?.trim();
  const title = label ? `${RULE_TEXT[TYPE].title}: ${label}` : RULE_TEXT[TYPE].title;
  const endError = errors.config?.endMinute?.message;
  return (
    <RuleCard
      id={id}
      title={title}
      description={RULE_TEXT[TYPE].description}
      active={rule?.active ?? false}
      onActiveChange={(on) => {
        card.setActive(on, () => current);
      }}
      toggling={card.toggling}
      alert={card.alert}
      onSubmit={(event) => void handleSubmit(card.save)(event)}
      saving={card.saving}
      submitLabel={rule === undefined ? 'Turn on' : 'Save'}
      onDelete={rule === undefined ? onDiscard : card.deleteRule}
      deleting={card.deleting}
      preview={<RulePreview rule={current} locale={locale} />}
    >
      <TextField
        id={`${id}-label`}
        label="Label (optional)"
        placeholder="Deep work"
        maxLength={RULE_LIMITS.focusLabelMax}
        error={errors.config?.label?.message}
        {...register('config.label')}
      />
      <Controller
        control={control}
        name="config.weekdays"
        render={({ field }) => (
          <WeekdayPicker
            id={`${id}-weekdays`}
            legend="Days"
            value={field.value}
            onChange={field.onChange}
            order={weekdays}
            locale={locale}
            error={errors.config?.weekdays?.message}
          />
        )}
      />
      <fieldset className="space-y-1.5">
        <legend className="text-sm font-medium">Time</legend>
        <div className="flex flex-wrap items-center gap-2">
          <Controller
            control={control}
            name="config.startMinute"
            render={({ field }) => (
              <TimeSelect
                id={`${id}-start`}
                label="Start"
                value={field.value}
                format={format}
                onChange={field.onChange}
              />
            )}
          />
          <span aria-hidden="true">–</span>
          <Controller
            control={control}
            name="config.endMinute"
            render={({ field }) => (
              <TimeSelect
                id={`${id}-end`}
                label="End"
                value={field.value}
                format={format}
                invalid={endError !== undefined}
                describedBy={endError ? `${id}-end-error` : undefined}
                onChange={field.onChange}
              />
            )}
          />
        </div>
        {endError && (
          <p id={`${id}-end-error`} className="text-sm text-destructive">
            {endError}
          </p>
        )}
      </fieldset>
    </RuleCard>
  );
}
