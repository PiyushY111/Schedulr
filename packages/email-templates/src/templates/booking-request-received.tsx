/** @jsxRuntime automatic */
import { Button, Heading, Layout, MeetingCard, Paragraph } from '../components';
import { fixtures } from '../fixtures';
import { formatInstant } from '../format';
import { bookingRequestReceivedSchema } from '../schemas';
import type { BookingRequestReceivedData } from '../schemas';

/** Phase 12 M2: the invitee's request is sent; the host confirms it, or it expires. */
export function BookingRequestReceived(data: BookingRequestReceivedData) {
  const until = formatInstant(data.expiresAt, data.recipientTimeZone, data);
  return (
    <Layout preheader={`${data.hostName} will confirm your request`}>
      <Heading>Request sent</Heading>
      <Paragraph>
        {`Hi ${data.inviteeName}, ${data.hostName} confirms each booking. The time is held for you until ${until}; you will get an email either way.`}
      </Paragraph>
      <MeetingCard meeting={data} showLocation={false} />
      {data.manageUrl === undefined ? null : (
        <Button href={data.manageUrl}>Withdraw the request</Button>
      )}
    </Layout>
  );
}

BookingRequestReceived.PreviewProps = bookingRequestReceivedSchema.parse(
  fixtures['booking.request-received'],
);

export default BookingRequestReceived;
