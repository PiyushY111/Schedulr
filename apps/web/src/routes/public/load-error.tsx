import { Alert, Button } from '@scheduler/ui';

/** A public page failed for a reason other than "not found": say so and offer a retry. */
export function LoadError({ onRetry }: { onRetry: () => void }) {
  return (
    <Alert role="alert" className="mx-auto flex max-w-xl items-center justify-between gap-4">
      <span>This page could not be loaded.</span>
      <Button size="sm" variant="outline" onClick={onRetry}>
        Try again
      </Button>
    </Alert>
  );
}
