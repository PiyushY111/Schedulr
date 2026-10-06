import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import * as React from 'react';

import { Button, Skeleton } from '@scheduler/ui';

import { FormAlert } from '../../../components/form-field.tsx';
import { formErrorMessage } from '../../../lib/form-errors.ts';
import { useDocumentTitle } from '../../../lib/use-document-title.ts';
import { meQueryOptions } from '../../auth/api.ts';
import { orderedWeekdays } from '../../availability/lib/rules-form.ts';
import { HolidaysSection } from '../../holidays/components/holidays-section.tsx';
import { useGlobalRules } from '../api/rules.ts';
import { singletonOf } from '../lib/rule-meta.ts';
import type { GlobalRuleView } from '../schemas/index.ts';

import { FocusBlockForm } from './rule-forms/focus-block.tsx';
import { MaxHoursForm } from './rule-forms/max-hours.tsx';
import { MaxPerDayForm } from './rule-forms/max-per-day.tsx';
import { MaxPerWeekForm } from './rule-forms/max-per-week.tsx';
import { MeetingFreeDaysForm } from './rule-forms/meeting-free-days.tsx';
import { MinGapForm } from './rule-forms/min-gap.tsx';
import type { RuleFormProps } from './rule-forms/types.ts';

/** Remounts a form when its stored config changes (a save, or another tab's edit). */
const formKey = (rule: GlobalRuleView | undefined) =>
  rule === undefined ? 'new' : `${rule.id}:${JSON.stringify(rule.config)}`;

function Section({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="space-y-3">
      <div>
        <h2 id={id} className="text-xl font-semibold tracking-tight">
          {title}
        </h2>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      {children}
    </section>
  );
}

/**
 * `/app/settings/scheduling-rules` (Phase 9 M8): owner-wide limits and protected time. Every
 * form validates with the API's schema and previews its effect before saving.
 */
export function RulesPage() {
  useDocumentTitle('Scheduling rules');
  const rules = useGlobalRules();
  const { data: me } = useQuery(meQueryOptions);
  const [drafts, setDrafts] = React.useState<number[]>([]);
  const nextDraft = React.useRef(0);

  if (rules.isError) return <FormAlert message={formErrorMessage(rules.error)} />;
  if (rules.data === undefined || !me) {
    return <Skeleton className="h-96 w-full" aria-label="Loading scheduling rules" />;
  }

  const common: Omit<RuleFormProps, 'rule'> = {
    locale: me.locale,
    format: me.timeFormat,
    weekdays: orderedWeekdays(me.weekStart),
  };
  const of = (type: Parameters<typeof singletonOf>[1]) => singletonOf(rules.data, type);
  const focusBlocks = rules.data.filter((rule) => rule.type === 'FOCUS_BLOCK');
  const discard = (draft: number) => {
    setDrafts((current) => current.filter((id) => id !== draft));
  };

  return (
    <div className="space-y-8">
      <div>
        <h2 className="text-2xl font-semibold tracking-tight">Scheduling rules</h2>
        <p className="text-muted-foreground">
          Rules apply to every event type. Bookings you already have are never cancelled.
        </p>
      </div>

      <Section
        id="rules-limits"
        title="Limits"
        description="Cap how much of your time meetings can take."
      >
        <div className="grid gap-4 lg:grid-cols-2">
          <MaxPerDayForm
            key={formKey(of('MAX_MEETINGS_PER_DAY'))}
            rule={of('MAX_MEETINGS_PER_DAY')}
            {...common}
          />
          <MaxPerWeekForm
            key={formKey(of('MAX_MEETINGS_PER_WEEK'))}
            rule={of('MAX_MEETINGS_PER_WEEK')}
            {...common}
          />
          <MaxHoursForm
            key={formKey(of('MAX_MEETING_HOURS_PER_DAY'))}
            rule={of('MAX_MEETING_HOURS_PER_DAY')}
            {...common}
          />
          <MinGapForm key={formKey(of('MIN_GAP'))} rule={of('MIN_GAP')} {...common} />
        </div>
      </Section>

      <Section
        id="rules-protected"
        title="Protected time"
        description="Days and hours nobody can book, in your own time zone."
      >
        <MeetingFreeDaysForm
          key={formKey(of('MEETING_FREE_WEEKDAYS'))}
          rule={of('MEETING_FREE_WEEKDAYS')}
          {...common}
        />
        <div className="space-y-4">
          {focusBlocks.map((rule) => (
            <FocusBlockForm key={formKey(rule)} rule={rule} idSuffix={rule.id} {...common} />
          ))}
          {drafts.map((draft) => (
            <FocusBlockForm
              key={`draft-${String(draft)}`}
              rule={undefined}
              idSuffix={`draft-${String(draft)}`}
              onDiscard={() => {
                discard(draft);
              }}
              onCreated={() => {
                discard(draft);
              }}
              {...common}
            />
          ))}
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setDrafts((current) => [...current, nextDraft.current]);
              nextDraft.current += 1;
            }}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add focus block
          </Button>
        </div>
      </Section>

      <Section
        id="rules-holidays"
        title="Public holidays"
        description="Close your booking page on your country’s public holidays."
      >
        <HolidaysSection timeZone={me.timeZone} locale={me.locale} />
      </Section>
    </div>
  );
}
