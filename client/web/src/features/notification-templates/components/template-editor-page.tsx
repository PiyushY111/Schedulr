import { ArrowLeft } from 'lucide-react';
import { Link, useParams, useSearchParams } from 'react-router-dom';

import { isTemplateSlot } from '@scheduler/shared';
import type { NotificationAudience, NotificationTrigger, TemplateSlot } from '@scheduler/shared';
import { Skeleton } from '@scheduler/ui';

import { FormAlert } from '../../../components/form-field.tsx';
import { formErrorMessage } from '../../../lib/form-errors.ts';
import { useDocumentTitle } from '../../../lib/use-document-title.ts';
import { useTemplateDefault, useTemplatesOverview } from '../api/templates.ts';
import { slotLabel, TEMPLATES_PATH } from '../lib/editor.ts';

import { TemplateEditor } from './template-editor.tsx';

function useSlot(): TemplateSlot | null {
  const { trigger = '', audience = '' } = useParams();
  return isTemplateSlot(trigger, audience)
    ? { trigger: trigger as NotificationTrigger, audience: audience as NotificationAudience }
    : null;
}

/** `/app/settings/notifications/templates/:trigger/:audience[?eventTypeId=]` (Phase 10 M2). */
export function TemplateEditorPage() {
  const slot = useSlot();
  if (slot === null) return <FormAlert message="This email cannot be customized." />;
  return <TemplateEditorLoader slot={slot} />;
}

function TemplateEditorLoader({ slot }: { slot: TemplateSlot }) {
  const [params] = useSearchParams();
  const eventTypeId = params.get('eventTypeId') ?? undefined;
  const { title, audience } = slotLabel(slot);
  useDocumentTitle(`${title} email`);
  const overview = useTemplatesOverview(eventTypeId);
  const defaults = useTemplateDefault(slot);

  const error = overview.error ?? defaults.error;
  if (error !== null) return <FormAlert message={formErrorMessage(error)} />;
  if (overview.data === undefined || defaults.data === undefined) {
    return <Skeleton className="h-96 w-full" aria-label="Loading the template" />;
  }

  const item = overview.data.items.find(
    (candidate) => candidate.trigger === slot.trigger && candidate.audience === slot.audience,
  );
  const own =
    eventTypeId === undefined
      ? (item?.global ?? null)
      : (overview.data.eventTemplates.find(
          (template) => template.trigger === slot.trigger && template.audience === slot.audience,
        ) ?? null);
  const start = own ?? item?.global ?? defaults.data;
  const initial = { subject: start.subject, body: start.body };

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <Link
          to={eventTypeId === undefined ? TEMPLATES_PATH : `/app/event-types/${eventTypeId}`}
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft aria-hidden className="size-4" />
          {eventTypeId === undefined ? 'All email templates' : 'Back to the event type'}
        </Link>
        <h2 className="text-2xl font-semibold tracking-tight">{title}</h2>
        <p className="text-muted-foreground">
          {`${audience}${eventTypeId === undefined ? ', for every event type' : ', for this event type only'}.`}
        </p>
      </div>
      {/* Remount on a save or reset elsewhere: the fields start from what is stored now. */}
      <TemplateEditor
        key={JSON.stringify(initial)}
        slot={slot}
        eventTypeId={eventTypeId}
        initial={initial}
        hasOverride={own !== null}
      />
    </div>
  );
}
