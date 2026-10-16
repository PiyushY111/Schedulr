/** @jsxRuntime automatic */
import { Button, Heading, Layout, MeetingCard, Paragraph } from '../components';
import { fixtures } from '../fixtures';
import { formatMeetingTime } from '../format';
import { bookingRescheduledSchema } from '../schemas';
import type { BookingRescheduledData } from '../schemas';

export function BookingRescheduled(data: BookingRescheduledData) {
  const when = formatMeetingTime(data.startUtc, data.endUtc, data.recipientTimeZone, data);
  const isInvitee = data.audience === 'invitee';
  const heading = data.locationOnly
    ? 'Meeting details updated'
    : isInvitee
      ? 'Your meeting was rescheduled'
      : 'A booking was rescheduled';
  const intro = data.locationOnly
    ? isInvitee
      ? `Hi ${data.inviteeName}, ${data.hostName} changed the details of your meeting. The time is the same; the calendar invite is updated.`
      : `You changed the details of ${data.eventTitle} with ${data.inviteeName}. The time is the same.`
    : isInvitee
      ? `Hi ${data.inviteeName}, your meeting with ${data.hostName} has a new time. The calendar invite is updated.`
      : `${data.inviteeName} (${data.inviteeEmail}) moved ${data.eventTitle} to a new time.`;
  return (
    <Layout
      preheader={
        data.locationOnly
          ? `${data.eventTitle}: details updated`
          : `${data.eventTitle} moved to ${when}`
      }
    >
      <Heading>{heading}</Heading>
      <Paragraph>{intro}</Paragraph>
      <MeetingCard
        meeting={data}
        previous={
          data.locationOnly
            ? undefined
            : { startUtc: data.previousStartUtc, endUtc: data.previousEndUtc }
        }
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
