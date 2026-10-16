/** @jsxRuntime automatic */
import { Button, Heading, Layout, MeetingCard, Muted, Paragraph } from '../components';
import { fixtures } from '../fixtures';
import { formatMeetingTime } from '../format';
import { bookingNeedsAttentionSchema } from '../schemas';
import type { BookingNeedsAttentionData } from '../schemas';

/** Phase 9 M3: the owner decides what happens to a booking whose Google event changed. */
export function BookingNeedsAttention(data: BookingNeedsAttentionData) {
  const moved = data.reason === 'moved';
  const googleTime =
    moved && data.googleStartUtc !== undefined && data.googleEndUtc !== undefined
      ? formatMeetingTime(data.googleStartUtc, data.googleEndUtc, data.recipientTimeZone, data)
      : null;
  return (
    <Layout preheader={`${data.eventTitle} with ${data.inviteeName} needs your attention`}>
      <Heading>
        {moved ? 'A booking was moved in Google' : 'A booking was deleted in Google'}
      </Heading>
      <Paragraph>
        {moved
          ? `The calendar event for ${data.eventTitle} with ${data.inviteeName} was moved in your Google Calendar.`
          : `The calendar event for ${data.eventTitle} with ${data.inviteeName} was deleted from your Google Calendar.`}
      </Paragraph>
      {googleTime === null ? null : <Paragraph>Google Calendar now shows: {googleTime}</Paragraph>}
      <Paragraph>The booking:</Paragraph>
      <MeetingCard meeting={data} showLocation={false} />
      <Paragraph>
        {`${data.inviteeName} still has the original time. Keep the booking (the calendar event is put back), cancel it, or dismiss this notice.`}
      </Paragraph>
      <Button href={data.bookingUrl}>Review booking</Button>
      <Muted>You get this email because you host this event.</Muted>
    </Layout>
  );
}

BookingNeedsAttention.PreviewProps = bookingNeedsAttentionSchema.parse(
  fixtures['booking.needs-attention'],
);

export default BookingNeedsAttention;
