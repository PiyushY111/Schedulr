/** @jsxRuntime automatic */
import { Button, Heading, Layout, MeetingCard, Paragraph } from '../components';
import { fixtures } from '../fixtures';
import { bookingRescheduleRequestedSchema } from '../schemas';
import type { BookingRescheduleRequestedData } from '../schemas';

/** Phase 10 M3 (D2): the owner cancelled the meeting and asks the invitee to pick a new time. */
export function BookingRescheduleRequested(data: BookingRescheduleRequestedData) {
  return (
    <Layout preheader={`${data.hostName} asked you to pick a new time`}>
      <Heading>Please pick a new time</Heading>
      <Paragraph>
        {`Hi ${data.inviteeName}, ${data.hostName} can no longer make this meeting and asked you to choose another time. The original time is cancelled.`}
      </Paragraph>
      {data.ownerMessage === undefined || data.ownerMessage === '' ? null : (
        <Paragraph>{`“${data.ownerMessage}” — ${data.hostName}`}</Paragraph>
      )}
      <MeetingCard meeting={data} showLocation={false} />
      <Button href={data.rescheduleUrl}>Pick a new time</Button>
    </Layout>
  );
}

BookingRescheduleRequested.PreviewProps = bookingRescheduleRequestedSchema.parse(
  fixtures['booking.reschedule-requested'],
);

export default BookingRescheduleRequested;
