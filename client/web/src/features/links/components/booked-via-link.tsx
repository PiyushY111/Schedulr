import { Button, toast } from '@scheduler/ui';

import { formErrorMessage } from '../../../lib/form-errors.ts';
import { useDuplicateLink } from '../api/links.ts';

/**
 * Booking detail (Phase 11 M2, D3): this booking used a single-use link, which stays used even if
 * the booking is cancelled; one click makes the person a fresh link with the same settings.
 */
export function BookedViaLink({ linkId }: { linkId: string }) {
  const duplicate = useDuplicateLink();

  const create = () => {
    duplicate.mutate(linkId, {
      onSuccess: (created) => {
        navigator.clipboard.writeText(created.url).then(
          () => toast.success('New link copied'),
          () => toast.info(`Copy this link: ${created.url}`, { duration: 15_000 }),
        );
      },
      onError: (error) => {
        toast.error(formErrorMessage(error));
      },
    });
  };

  return (
    <section aria-labelledby="booked-via-link" className="space-y-2 rounded-md border p-3">
      <h3 id="booked-via-link" className="text-sm font-semibold">
        Booked with a single-use link
      </h3>
      <p className="text-sm text-muted-foreground">That link is used up and stays that way.</p>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={duplicate.isPending}
        onClick={create}
      >
        Create a new link for this person
      </Button>
    </section>
  );
}
