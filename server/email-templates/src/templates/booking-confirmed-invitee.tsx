/** @jsxRuntime automatic */
import { Link } from '@react-email/components';

import { Button, Heading, Layout, MeetingCard, Muted, Paragraph } from '../components';
import { fixtures } from '../fixtures';
import { formatMeetingTime } from '../format';
import { bookingConfirmedInviteeSchema } from '../schemas';
import type { BookingConfirmedInviteeData } from '../schemas';

export function BookingConfirmedInvitee(data: BookingConfirmedInviteeData) {
  const when = formatMeetingTime(data.startUtc, data.endUtc, data.recipientTimeZone, data);
  return (
    <Layout preheader={`${data.eventTitle} with ${data.hostName}: ${when}`}>
      <Heading>Your meeting is confirmed</Heading>
      <Paragraph>
        Hi {data.inviteeName}, you&apos;re booked with {data.hostName}. A calendar invite is
        attached.
      </Paragraph>
      <MeetingCard meeting={data} />
      {data.manageUrl === undefined ? null : (
        <Button href={data.manageUrl}>Reschedule or cancel</Button>
      )}
      {data.icsUrl === undefined ? null : (
        <Muted>
          Need the invite again? <Link href={data.icsUrl}>Download the calendar file</Link>.
        </Muted>
      )}
    </Layout>
  );
}

BookingConfirmedInvitee.PreviewProps = bookingConfirmedInviteeSchema.parse(
  fixtures['booking.confirmed.invitee'],
);

export default BookingConfirmedInvitee;
