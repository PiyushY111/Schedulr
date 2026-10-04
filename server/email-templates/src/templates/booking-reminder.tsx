/** @jsxRuntime automatic */
import { Button, Heading, Layout, MeetingCard, Paragraph } from '../components';
import { fixtures } from '../fixtures';
import { formatMeetingTime } from '../format';
import { bookingReminderSchema } from '../schemas';
import type { BookingReminderData } from '../schemas';

export function BookingReminder(data: BookingReminderData) {
  const when = formatMeetingTime(data.startUtc, data.endUtc, data.recipientTimeZone, data);
  const withWhom = data.audience === 'invitee' ? data.hostName : data.inviteeName;
  return (
    <Layout
      preheader={`${data.eventTitle} ${data.relative}: ${when}`}
      unsubscribeUrl={data.unsubscribeUrl}
    >
      <Heading>{`Starting ${data.relative}`}</Heading>
      <Paragraph>
        {data.eventTitle} with {withWhom} starts {data.relative}.
      </Paragraph>
      <MeetingCard meeting={data} />
      {data.audience === 'owner' ? (
        <Button href={data.bookingUrl}>View booking</Button>
      ) : data.manageUrl === undefined ? null : (
        <Button href={data.manageUrl}>Reschedule or cancel</Button>
      )}
    </Layout>
  );
}

BookingReminder.PreviewProps = bookingReminderSchema.parse(fixtures['booking.reminder']);

export default BookingReminder;
