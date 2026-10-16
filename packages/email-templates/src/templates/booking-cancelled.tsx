/** @jsxRuntime automatic */
import { Button, Heading, Layout, MeetingCard, Paragraph } from '../components';
import { fixtures } from '../fixtures';
import { bookingCancelledSchema } from '../schemas';
import type { BookingCancelledData } from '../schemas';

function intro(data: BookingCancelledData): string {
  const by = data.cancelledBy === 'owner' ? data.hostName : data.inviteeName;
  return data.audience === 'invitee'
    ? `Hi ${data.inviteeName}, your meeting with ${data.hostName} was cancelled by ${by}.`
    : `${data.eventTitle} with ${data.inviteeName} (${data.inviteeEmail}) was cancelled by ${by}.`;
}

export function BookingCancelled(data: BookingCancelledData) {
  return (
    <Layout preheader={`Cancelled: ${data.eventTitle}`}>
      <Heading>{`Cancelled: ${data.eventTitle}`}</Heading>
      <Paragraph>{intro(data)}</Paragraph>
      {data.cancelReason === undefined || data.cancelReason === '' ? null : (
        <Paragraph>Reason: {data.cancelReason}</Paragraph>
      )}
      <MeetingCard meeting={data} showLocation={false} />
      {data.audience === 'owner' ? (
        <Button href={data.bookingUrl}>View booking</Button>
      ) : data.rebookUrl === undefined ? null : (
        <Button href={data.rebookUrl}>Book another time</Button>
      )}
    </Layout>
  );
}

BookingCancelled.PreviewProps = bookingCancelledSchema.parse(fixtures['booking.cancelled']);

export default BookingCancelled;
