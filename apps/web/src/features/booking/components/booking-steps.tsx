import { Stepper } from '@scheduler/ui';

const STEPS = [
  { id: 'time', title: 'Pick a time' },
  { id: 'details', title: 'Your details' },
  { id: 'done', title: 'Confirmed' },
];

export type BookingStage = 'time' | 'details' | 'done';

const INDEX: Record<BookingStage, number> = { time: 0, details: 1, done: STEPS.length };

/** Where the invitee is in the booking: one thing to do per screen (DevClub UI Stepper). */
export function BookingSteps({ stage }: { stage: BookingStage }) {
  return (
    <Stepper
      steps={STEPS}
      currentStep={INDEX[stage]}
      orientation="horizontal"
      ariaLabel="Booking progress"
      className="mx-auto w-full max-w-md"
    />
  );
}
