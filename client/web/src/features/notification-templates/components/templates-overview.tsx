import { AlertTriangle } from 'lucide-react';
import { Link } from 'react-router-dom';

import type { TemplateOverviewItem } from '@scheduler/shared';
import { Badge, Skeleton } from '@scheduler/ui';

import { FormAlert } from '../../../components/form-field.tsx';
import { formErrorMessage } from '../../../lib/form-errors.ts';
import { fromIsoUtc } from '../../../lib/time.ts';
import { useTemplatesOverview } from '../api/templates.ts';
import { slotLabel, templateEditorPath } from '../lib/editor.ts';

function StatusBadges({ item }: { item: TemplateOverviewItem }) {
  const events = item.eventOverrides;
  return (
    <div className="flex flex-wrap gap-1.5">
      {item.global === null ? (
        <Badge variant="outline">Default</Badge>
      ) : (
        <Badge variant="success">Customized</Badge>
      )}
      {events > 0 && (
        <Badge variant="secondary">{`Customized for ${String(events)} event${events === 1 ? '' : 's'}`}</Badge>
      )}
    </div>
  );
}

function FallbackWarning({ at }: { at: string }) {
  const when = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' }).format(
    fromIsoUtc(at),
  );
  return (
    <p className="mt-1 flex items-center gap-1 text-xs text-destructive">
      <AlertTriangle aria-hidden className="size-3.5" />
      {`Your wording could not be used on ${when}; the default was sent. Check the template.`}
    </p>
  );
}

/**
 * Settings → Notifications → Email templates (Phase 10 M2): every email the owner can reword,
 * with whether the built-in wording, a global version or event-specific versions are in use.
 */
export function TemplatesOverview() {
  const overview = useTemplatesOverview();

  if (overview.isError) return <FormAlert message={formErrorMessage(overview.error)} />;
  if (overview.data === undefined) {
    return <Skeleton className="h-80 w-full" aria-label="Loading email templates" />;
  }

  return (
    <section aria-labelledby="email-templates" className="space-y-3">
      <div>
        <h2 id="email-templates" className="text-xl font-semibold tracking-tight">
          Email templates
        </h2>
        <p className="text-sm text-muted-foreground">
          Use your own words. Each event type can also have its own version (edit it from the
          event’s Notifications section).
        </p>
      </div>
      <div className="overflow-x-auto rounded-lg border">
        <table aria-label="Email templates" className="w-full text-sm">
          <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <th scope="col" className="px-4 py-2 font-medium">
                Email
              </th>
              <th scope="col" className="px-4 py-2 font-medium">
                Wording
              </th>
              <th scope="col" className="px-4 py-2">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {overview.data.items.map((item) => {
              const { title, audience } = slotLabel(item);
              return (
                <tr key={`${item.trigger}/${item.audience}`} className="align-top">
                  <th scope="row" className="px-4 py-3 text-left font-medium">
                    {title}
                    <span className="block text-xs font-normal text-muted-foreground">
                      {audience}
                    </span>
                  </th>
                  <td className="px-4 py-3">
                    <StatusBadges item={item} />
                    {item.lastFallbackAt !== null && <FallbackWarning at={item.lastFallbackAt} />}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Link
                      to={templateEditorPath(item)}
                      aria-label={`Edit ${title} ${audience.toLowerCase()}`}
                      className="font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      Edit
                    </Link>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
