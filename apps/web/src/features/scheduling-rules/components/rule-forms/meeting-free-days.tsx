import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useForm } from 'react-hook-form';
import type { FieldPath } from 'react-hook-form';
import type { z } from 'zod';

import { DEFAULT_RULES, RULE_TEXT } from '../../lib/rule-meta.ts';
import { useRuleCard } from '../../lib/use-rule-card.ts';
import { ruleSchemaFor } from '../../schemas/index.ts';
import { RuleCard } from '../rule-card.tsx';
import { RulePreview } from '../rule-preview.tsx';
import { WeekdayPicker } from '../weekday-picker.tsx';

import { configOf } from './types.ts';
import type { RuleFormProps } from './types.ts';

const TYPE = 'MEETING_FREE_WEEKDAYS';
const schema = ruleSchemaFor(TYPE);
type Values = z.infer<typeof schema>;

export function MeetingFreeDaysForm({ rule, locale, weekdays }: RuleFormProps) {
  const {
    control,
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
  return (
    <RuleCard
      id="rule-meeting-free"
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
      <Controller
        control={control}
        name="config.weekdays"
        render={({ field }) => (
          <WeekdayPicker
            id="rule-meeting-free-weekdays"
            legend="Days without meetings"
            value={field.value}
            onChange={field.onChange}
            order={weekdays}
            locale={locale}
            error={errors.config?.weekdays?.message}
          />
        )}
      />
    </RuleCard>
  );
}
