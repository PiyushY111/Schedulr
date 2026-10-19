/** @jsxRuntime automatic */
import { Button, Heading, Layout, MeetingCard, Paragraph } from '../components';
import { fixtures } from '../fixtures';
import { bookingHostChangedSchema } from '../schemas';
import type { BookingHostChangedData } from '../schemas';

/** Phase 13 M3: the meeting is no longer on your calendar; another host takes it. */
export function BookingHostChanged(data: BookingHostChangedData) {
  return (
    <Layout preheader={`${data.eventTitle} moved to ${data.hostName}`}>
      <Heading>{`Moved to ${data.hostName}`}</Heading>
      <Paragraph>
        {`Hi ${data.previousHostName}, ${data.eventTitle} with ${data.inviteeName} (${data.inviteeEmail}) is now hosted by ${data.hostName}. It was removed from your calendar.`}
      </Paragraph>
      <MeetingCard meeting={data} showLocation={false} />
      <Button href={data.bookingUrl}>View booking</Button>
    </Layout>
  );
}

BookingHostChanged.PreviewProps = bookingHostChangedSchema.parse(fixtures['booking.host-changed']);

export default BookingHostChanged;
