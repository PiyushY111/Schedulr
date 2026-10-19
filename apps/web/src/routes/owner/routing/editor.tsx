import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { Link, useParams, useSearchParams } from 'react-router-dom';

import { Skeleton, Tabs, TabsContent, TabsList, TabsTrigger } from '@scheduler/ui';

import { FormAlert } from '../../../components/form-field.tsx';
import { PageHeader } from '../../../components/page-header.tsx';
import { CopyLinkButton } from '../../../features/event-types/components/copy-link-button.tsx';
import { routingFormQuery } from '../../../features/routing/api.ts';
import { FormBuilder } from '../../../features/routing/components/form-builder.tsx';
import { FormSettings } from '../../../features/routing/components/form-settings.tsx';
import { RuleBuilder } from '../../../features/routing/components/rule-builder.tsx';
import { StatsPanel } from '../../../features/routing/components/stats-panel.tsx';
import { TestPanel } from '../../../features/routing/components/test-panel.tsx';
import { ApiError } from '../../../lib/api-client.ts';
import { formErrorMessage } from '../../../lib/form-errors.ts';
import { useDocumentTitle } from '../../../lib/use-document-title.ts';

const TABS = [
  ['questions', 'Questions'],
  ['rules', 'Rules'],
  ['test', 'Test'],
  ['stats', 'Stats'],
  ['settings', 'Settings'],
] as const;
type Tab = (typeof TABS)[number][0];
const PANEL = 'mt-5 rounded-xl border bg-card p-5 sm:p-6';

/** `/app/routing-forms/:id` (Phase 13 M4): build, route, test and measure one form. */
export function RoutingFormEditorPage() {
  const { id = '' } = useParams();
  const form = useQuery(routingFormQuery(id));
  const [params, setParams] = useSearchParams();
  const requested = params.get('tab');
  const tab: Tab = TABS.some(([key]) => key === requested) ? (requested as Tab) : 'questions';
  useDocumentTitle(form.data?.title ?? 'Routing form');

  const back = (
    <Link to="/app/routing-forms" className="inline-flex items-center gap-1 hover:text-foreground">
      <ArrowLeft className="h-4 w-4" aria-hidden="true" />
      Routing forms
    </Link>
  );
  if (form.isError) {
    return (
      <div className="space-y-4">
        {back}
        <FormAlert
          message={
            form.error instanceof ApiError && form.error.status === 404
              ? 'This routing form does not exist.'
              : formErrorMessage(form.error)
          }
        />
      </div>
    );
  }
  if (form.data === undefined) {
    return (
      <div role="status" aria-label="Loading routing form">
        <Skeleton className="h-80 w-full rounded-xl" />
      </div>
    );
  }
  const data = form.data;
  return (
    <div>
      <PageHeader
        kicker={back}
        title={data.title}
        description={data.active ? 'Live at its link.' : 'Off: the link shows "not found".'}
        actions={<CopyLinkButton url={data.publicUrl} title={data.title} />}
      />
      <Tabs
        value={tab}
        onValueChange={(next) => {
          setParams({ tab: next }, { replace: true });
        }}
      >
        <TabsList aria-label="Routing form">
          {TABS.map(([key, label]) => (
            <TabsTrigger key={key} value={key}>
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
        {/* Keyed by the saved form: a save resets each panel's draft to what was stored. */}
        <TabsContent value="questions" className={PANEL}>
          <FormBuilder key={data.updatedAt} form={data} />
        </TabsContent>
        <TabsContent value="rules" className={PANEL}>
          <RuleBuilder form={data} />
        </TabsContent>
        <TabsContent value="test" className={PANEL}>
          <TestPanel form={data} />
        </TabsContent>
        <TabsContent value="stats" className={PANEL}>
          <StatsPanel form={data} />
        </TabsContent>
        <TabsContent value="settings" className={PANEL}>
          <FormSettings key={data.updatedAt} form={data} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
