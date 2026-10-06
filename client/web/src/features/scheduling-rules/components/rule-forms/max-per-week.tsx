import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import type { FieldPath } from 'react-hook-form';
import type { z } from 'zod';

import { TextField } from '../../../../components/form-field.tsx';
import { DEFAULT_RULES, RULE_TEXT } from '../../lib/rule-meta.ts';
import { useRuleCard } from '../../lib/use-rule-card.ts';
import { RULE_LIMITS, ruleSchemaFor } from '../../schemas/index.ts';
import { RuleCard } from '../rule-card.tsx';
import { RulePreview } from '../rule-preview.tsx';

import { configOf } from './types.ts';
import type { RuleFormProps } from './types.ts';

const TYPE = 'MAX_MEETINGS_PER_WEEK';
const schema = ruleSchemaFor(TYPE);
type Values = z.infer<typeof schema>;

export function MaxPerWeekForm({ rule, locale }: RuleFormProps) {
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
  return (
    <RuleCard
      id="rule-max-per-week"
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
      <TextField
        id="rule-max-per-week-limit"
        label="Most meetings in a week"
        type="number"
        inputMode="numeric"
        min={RULE_LIMITS.perWeek.min}
        max={RULE_LIMITS.perWeek.max}
        className="w-32"
        error={errors.config?.limit?.message}
        {...register('config.limit', { valueAsNumber: true })}
      />
    </RuleCard>
  );
}
