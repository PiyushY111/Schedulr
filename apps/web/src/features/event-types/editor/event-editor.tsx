import { zodResolver } from '@hookform/resolvers/zod';
import * as React from 'react';
import { useForm } from 'react-hook-form';
import type { FieldValues, UseFormReturn } from 'react-hook-form';
import { useSearchParams } from 'react-router-dom';

import { eventSettingsSchema } from '@scheduler/shared';
import type { EventSettings, EventTypeView } from '@scheduler/shared';
import { Button, Tabs, TabsContent, TabsList, TabsTrigger, toast } from '@scheduler/ui';

import { FormAlert } from '../../../components/form-field.tsx';
import { ApiError } from '../../../lib/api-client.ts';
import { formErrorMessage, serverFieldErrors } from '../../../lib/form-errors.ts';
import type { ScheduleSummary } from '../../availability/api/schedules.ts';
import { QuestionBuilder } from '../../questions/components/question-builder.tsx';
import { useSaveEventSettings, useUpdateEventType } from '../api/event-types.ts';

import {
  detailsOf,
  detailsPatch,
  detailsSchema,
  EDITOR_TABS,
  fieldId,
  firstInScreenOrder,
  serverIssues,
  TAB_FIELDS,
  TAB_LABELS,
  tabOf,
} from './form-model.ts';
import type { DetailsInput, DetailsOutput, EditorTab } from './form-model.ts';
import { DetailsTab } from './tabs/details-tab.tsx';
import { HostsTab } from './tabs/hosts-tab.tsx';
import { InviteeOptionsTab } from './tabs/invitee-options-tab.tsx';
import { LimitsTab } from './tabs/limits-tab.tsx';
import { NotificationsTab } from './tabs/notifications-tab.tsx';
import { SchedulingTab } from './tabs/scheduling-tab.tsx';
import { WaitlistTab } from './tabs/waitlist-tab.tsx';

/** Each tab's settings sit on one raised panel. */
const PANEL = 'mt-5 rounded-xl border bg-card p-5 sm:p-6';

interface EventEditorProps {
  eventType: EventTypeView;
  settings: EventSettings;
  schedules: ScheduleSummary[];
  username: string;
  /** Google Meet locations can be added (an ACTIVE connection holds the destination). */
  meetReady: boolean;
}

/** Questions save on their own (PUT the list), outside the two editor forms. */
const QUESTIONS_TAB = 'questions';
/** Phase 13 M2: hosts save on their own too (PUT the hosts). */
const HOSTS_TAB = 'hosts';
/** Phase 13 M6: who waits for the event's full times. */
const WAITLIST_TAB = 'waitlist';
type OwnTab = typeof QUESTIONS_TAB | typeof HOSTS_TAB | typeof WAITLIST_TAB;
const isOwnTab = (value: string | null): value is OwnTab =>
  value === QUESTIONS_TAB || value === HOSTS_TAB || value === WAITLIST_TAB;

const isTab = (value: string | null): value is EditorTab =>
  EDITOR_TABS.includes(value as EditorTab);

/** Which tabs have unsaved changes or errors (by the top-level keys they show). */
function tabMarks(forms: readonly UseFormReturn<FieldValues, unknown, FieldValues>[]) {
  const dirty = new Set(forms.flatMap((form) => Object.keys(form.formState.dirtyFields)));
  const errored = new Set(forms.flatMap((form) => Object.keys(form.formState.errors)));
  return (tab: EditorTab) => ({
    dirty: TAB_FIELDS[tab].some((key) => dirty.has(key)),
    error: TAB_FIELDS[tab].some((key) => errored.has(key)),
  });
}

/**
 * Two forms, two saves (decision D2): Details → PATCH the event type; the other three tabs are
 * one settings form → PUT the settings. One Save button runs both.
 */
export function EventEditor({
  eventType,
  settings,
  schedules,
  username,
  meetReady,
}: EventEditorProps) {
  const [params, setParams] = useSearchParams();
  const requested = params.get('tab');
  const tab: EditorTab | OwnTab = isOwnTab(requested)
    ? requested
    : isTab(requested)
      ? requested
      : 'details';
  // The builder loads its own data: mount it once it is first opened, then keep it (drafts).
  const [questionsOpened, setQuestionsOpened] = React.useState(tab === QUESTIONS_TAB);
  if (tab === QUESTIONS_TAB && !questionsOpened) setQuestionsOpened(true);
  /** The field to focus once it is visible (a ref: focusing needs no render of its own). */
  const focusTarget = React.useRef<string | undefined>(undefined);
  const [formError, setFormError] = React.useState<string | undefined>();
  const updateEvent = useUpdateEventType(eventType.id);
  const saveSettings = useSaveEventSettings(eventType.id);
  const saving = updateEvent.isPending || saveSettings.isPending;

  const details = useForm<DetailsInput, unknown, DetailsOutput>({
    resolver: zodResolver(detailsSchema),
    defaultValues: detailsOf(eventType),
  });
  const settingsForm = useForm<EventSettings>({
    resolver: zodResolver(eventSettingsSchema),
    defaultValues: settings,
  });

  const selectTab = (next: string) => {
    setParams(
      (current) => {
        const copy = new URLSearchParams(current);
        copy.set('tab', next);
        return copy;
      },
      { replace: true },
    );
  };

  // The tab switch goes through the URL (and errors re-render the form): focus in the first
  // commit where the field is visible.
  React.useLayoutEffect(() => {
    if (focusTarget.current === undefined) return;
    const element = document.getElementById(fieldId(focusTarget.current));
    if (!element || element.closest('[hidden]')) return;
    element.focus();
    focusTarget.current = undefined;
  });

  /** Paths come from the schemas (what the resolver reports) plus server errors set by hand. */
  const showFirstError = (extra: readonly string[] = []) => {
    const schemaPaths = [
      ...(detailsSchema.safeParse(details.getValues()).error?.issues ?? []),
      ...(eventSettingsSchema.safeParse(settingsForm.getValues()).error?.issues ?? []),
    ].map((issue) => issue.path.join('.'));
    const first = firstInScreenOrder([...schemaPaths, ...extra]);
    if (first === undefined) return;
    focusTarget.current = first;
    selectTab(tabOf(first));
  };

  const applyServerError = (error: unknown, form: 'details' | 'settings') => {
    if (form === 'details' && error instanceof ApiError && error.code === 'SLUG_TAKEN') {
      const { suggestion } = (error.details ?? {}) as { suggestion?: string };
      if (suggestion !== undefined) details.setValue('slug', suggestion, { shouldDirty: true });
      details.setError('slug', { type: 'server', message: error.message });
      showFirstError(['slug']);
      return;
    }
    const issues = serverIssues(error);
    const fallback = Object.entries(serverFieldErrors(error)).map(([path, message]) => ({
      path,
      message,
    }));
    const found = issues.length > 0 ? issues : fallback;
    if (found.length === 0) {
      setFormError(formErrorMessage(error));
      return;
    }
    for (const { path, message } of found) {
      if (form === 'details')
        details.setError(path as keyof DetailsInput, { type: 'server', message });
      else settingsForm.setError(path as keyof EventSettings, { type: 'server', message });
    }
    showFirstError(found.map(({ path }) => path));
  };

  const save = async () => {
    setFormError(undefined);
    const [detailsValid, settingsValid] = await Promise.all([
      details.trigger(),
      settingsForm.trigger(),
    ]);
    if (!detailsValid || !settingsValid) {
      showFirstError();
      return;
    }
    // dirtyFields, not isDirty: RHF only tracks formState values that render reads (tabMarks).
    if (Object.keys(details.formState.dirtyFields).length > 0) {
      const patch = detailsPatch(
        detailsSchema.parse(details.getValues()),
        details.formState.dirtyFields,
      );
      try {
        details.reset(detailsOf(await updateEvent.mutateAsync(patch)));
      } catch (error) {
        applyServerError(error, 'details');
        return;
      }
    }
    try {
      const saved = await saveSettings.mutateAsync(
        eventSettingsSchema.parse(settingsForm.getValues()),
      );
      settingsForm.reset(saved);
    } catch (error) {
      applyServerError(error, 'settings');
      return;
    }
    toast.success('Saved');
  };

  const marks = tabMarks([
    details as unknown as UseFormReturn<FieldValues, unknown, FieldValues>,
    settingsForm as unknown as UseFormReturn<FieldValues, unknown, FieldValues>,
  ]);
  const unsavedTabs = EDITOR_TABS.filter((key) => marks(key).dirty).map((key) => TAB_LABELS[key]);

  return (
    <form
      noValidate
      className="space-y-6 pb-24"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <FormAlert message={formError} />
      {/* Panels stay mounted (hidden when inactive) so every field keeps its value and state. */}
      <Tabs value={tab} onValueChange={selectTab}>
        <TabsList aria-label="Event settings">
          {EDITOR_TABS.map((key) => {
            const { dirty, error } = marks(key);
            return (
              <TabsTrigger key={key} value={key}>
                {TAB_LABELS[key]}
                {(dirty || error) && (
                  <span
                    className={`h-2 w-2 rounded-full ${error ? 'bg-destructive' : 'bg-primary'}`}
                    aria-hidden="true"
                  />
                )}
                {error ? (
                  <span className="sr-only">, has errors</span>
                ) : dirty ? (
                  <span className="sr-only">, unsaved changes</span>
                ) : null}
              </TabsTrigger>
            );
          })}
          <TabsTrigger value={QUESTIONS_TAB}>Questions</TabsTrigger>
          <TabsTrigger value={HOSTS_TAB}>Hosts</TabsTrigger>
          <TabsTrigger value={WAITLIST_TAB}>Waitlist</TabsTrigger>
        </TabsList>
        <TabsContent value="details" forceMount hidden={tab !== 'details'} className={PANEL}>
          <DetailsTab form={details} username={username} meetReady={meetReady} />
        </TabsContent>
        <TabsContent value="scheduling" forceMount hidden={tab !== 'scheduling'} className={PANEL}>
          <SchedulingTab form={settingsForm} schedules={schedules} />
        </TabsContent>
        <TabsContent value="limits" forceMount hidden={tab !== 'limits'} className={PANEL}>
          <LimitsTab form={settingsForm} />
        </TabsContent>
        <TabsContent value="invitee" forceMount hidden={tab !== 'invitee'} className={PANEL}>
          <InviteeOptionsTab form={settingsForm} />
        </TabsContent>
        <TabsContent
          value="notifications"
          forceMount
          hidden={tab !== 'notifications'}
          className={PANEL}
        >
          <NotificationsTab form={settingsForm} eventTypeId={eventType.id} />
        </TabsContent>
        <TabsContent
          value={QUESTIONS_TAB}
          forceMount
          hidden={tab !== QUESTIONS_TAB}
          className={PANEL}
        >
          {questionsOpened && <QuestionBuilder eventTypeId={eventType.id} />}
        </TabsContent>
        <TabsContent value={HOSTS_TAB} className={PANEL}>
          <HostsTab eventTypeId={eventType.id} />
        </TabsContent>
        <TabsContent value={WAITLIST_TAB} className={PANEL}>
          <WaitlistTab eventTypeId={eventType.id} />
        </TabsContent>
      </Tabs>
      <div className="sticky bottom-0 -mx-4 flex items-center justify-end gap-3 border-t bg-background/95 px-4 py-3 backdrop-blur-xs sm:-mx-6 sm:px-6 lg:-mx-10 lg:px-10">
        <p
          className="flex items-center gap-1.5 text-sm font-semibold text-amber-700 dark:text-amber-300"
          aria-live="polite"
        >
          {unsavedTabs.length > 0 && (
            <>
              <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-current" />
              {`Unsaved changes: ${unsavedTabs.join(', ')}`}
            </>
          )}
        </p>
        <Button type="submit" disabled={saving}>
          Save
        </Button>
      </div>
    </form>
  );
}
