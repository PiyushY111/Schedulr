import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@scheduler/ui';

interface DeleteEventDialogProps {
  title: string | undefined;
  onConfirm: () => void;
  onOpenChange: (open: boolean) => void;
}

/** Open while `title` is set. */
export function DeleteEventDialog({ title, onConfirm, onOpenChange }: DeleteEventDialogProps) {
  return (
    <AlertDialog open={title !== undefined} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete {title}?</AlertDialogTitle>
          <AlertDialogDescription>
            Existing bookings are kept. The link stops working.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>Delete</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
