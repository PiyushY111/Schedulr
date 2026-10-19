/** @jsxRuntime automatic */
import { Button, Heading, Layout, MeetingCard, Muted, Paragraph } from '../components';
import { fixtures } from '../fixtures';
import { formatInstant } from '../format';
import { bookingApprovalRequestedSchema } from '../schemas';
import type { BookingApprovalRequestedData } from '../schemas';

/**
 * Phase 12 M2: a booking request for the owner. Each button opens a confirm page (mail scanners
 * that open links change nothing); the request expires on its own if nobody answers.
 */
export function BookingApprovalRequested(data: BookingApprovalRequestedData) {
  const until = formatInstant(data.expiresAt, data.recipientTimeZone, data);
  return (
    <Layout preheader={`${data.inviteeName} asks for ${data.eventTitle}`}>
      <Heading>{`${data.inviteeName} asks to book ${data.eventTitle}`}</Heading>
      <Paragraph>
        {`${data.inviteeName} (${data.inviteeEmail}) is waiting for your answer. The time is held until ${until}; after that the request expires.`}
      </Paragraph>
      <MeetingCard meeting={data} showLocation={false} />
      {data.answers.map((answer) => (
        <Paragraph key={answer.label}>{`${answer.label}: ${answer.value}`}</Paragraph>
      ))}
      <Button href={data.approveUrl}>Approve</Button>
      <Button href={data.declineUrl}>Decline</Button>
      <Muted>
        <a href={data.bookingUrl}>Open it in your bookings</a>
      </Muted>
    </Layout>
  );
}

BookingApprovalRequested.PreviewProps = bookingApprovalRequestedSchema.parse(
  fixtures['booking.approval-requested'],
);

export default BookingApprovalRequested;
