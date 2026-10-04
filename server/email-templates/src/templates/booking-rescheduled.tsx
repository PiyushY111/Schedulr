/** @jsxRuntime automatic */
import { Button, Heading, Layout, MeetingCard, Paragraph } from '../components';
import { fixtures } from '../fixtures';
import { formatMeetingTime } from '../format';
import { bookingRescheduledSchema } from '../schemas';
import type { BookingRescheduledData } from '../schemas';

export function BookingRescheduled(data: BookingRescheduledData) {
  const when = formatMeetingTime(data.startUtc, data.endUtc, data.recipientTimeZone, data);
  const isInvitee = data.audience === 'invitee';
  return (
    <Layout preheader={`${data.eventTitle} moved to ${when}`}>
      <Heading>{isInvitee ? 'Your meeting was rescheduled' : 'A booking was rescheduled'}</Heading>
      <Paragraph>
        {isInvitee
          ? `Hi ${data.inviteeName}, your meeting with ${data.hostName} has a new time. The calendar invite is updated.`
          : `${data.inviteeName} (${data.inviteeEmail}) moved ${data.eventTitle} to a new time.`}
      </Paragraph>
      <MeetingCard
        meeting={data}
        previous={{ startUtc: data.previousStartUtc, endUtc: data.previousEndUtc }}
      />
      {data.audience === 'owner' ? (
        <Button href={data.bookingUrl}>View booking</Button>
      ) : data.manageUrl === undefined ? null : (
        <Button href={data.manageUrl}>Reschedule or cancel</Button>
      )}
    </Layout>
  );
}

BookingRescheduled.PreviewProps = bookingRescheduledSchema.parse(fixtures['booking.rescheduled']);

export default BookingRescheduled;
