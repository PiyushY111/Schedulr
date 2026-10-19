/** @jsxRuntime automatic */
import { Button, Heading, Layout, MeetingCard, Paragraph } from '../components';
import { fixtures } from '../fixtures';
import { bookingRequestDeclinedSchema } from '../schemas';
import type { BookingRequestDeclinedData } from '../schemas';

/** Phase 12 M2: the host declined the request, or it expired unanswered; the time is free again. */
export function BookingRequestDeclined(data: BookingRequestDeclinedData) {
  const what = data.expired
    ? `${data.hostName} did not confirm your request in time, so it has expired.`
    : `${data.hostName} declined your request.`;
  return (
    <Layout preheader={data.expired ? 'Your request expired' : 'Your request was declined'}>
      <Heading>{data.expired ? 'Request expired' : 'Request declined'}</Heading>
      <Paragraph>{`Hi ${data.inviteeName}, ${what}`}</Paragraph>
      {data.ownerMessage === undefined || data.ownerMessage === '' ? null : (
        <Paragraph>{`“${data.ownerMessage}” — ${data.hostName}`}</Paragraph>
      )}
      <MeetingCard meeting={data} showLocation={false} />
      {data.rebookUrl === undefined ? null : (
        <Button href={data.rebookUrl}>Ask for another time</Button>
      )}
    </Layout>
  );
}

BookingRequestDeclined.PreviewProps = bookingRequestDeclinedSchema.parse(
  fixtures['booking.request-declined'],
);

export default BookingRequestDeclined;
