import type { TemplatePreview } from '@scheduler/shared';
import { Skeleton } from '@scheduler/ui';

interface LivePreviewProps {
  preview: TemplatePreview | undefined;
  isFetching: boolean;
}

/**
 * The whole email as it would be sent. `sandbox=""` gives the frame no scripts, no forms and an
 * opaque origin, so even a mistake in the rendered HTML cannot touch the app.
 */
export function LivePreview({ preview, isFetching }: LivePreviewProps) {
  const rendered = preview?.rendered ?? null;
  return (
    <section aria-labelledby="preview-heading" aria-busy={isFetching} className="space-y-2">
      <h3 id="preview-heading" className="text-sm font-medium">
        Preview
      </h3>
      {preview === undefined ? (
        <Skeleton className="h-96 w-full" aria-label="Loading the preview" />
      ) : (
        <>
          <p className="text-sm">
            <span className="text-muted-foreground">Subject: </span>
            {rendered === null ? '—' : rendered.subject}
          </p>
          <iframe
            title="Email preview"
            sandbox=""
            srcDoc={rendered?.html ?? '<p>Fix the problems listed to see the preview.</p>'}
            className="h-[32rem] w-full rounded-md border bg-white"
          />
        </>
      )}
    </section>
  );
}
