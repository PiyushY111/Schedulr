/** @jsxRuntime automatic */
import { Section } from '@react-email/components';

import { Button, Heading, Layout, MeetingCard, Muted, Paragraph } from '../components';
import { fixtures } from '../fixtures';
import { formatMeetingTime } from '../format';
import { bookingConfirmedOwnerSchema } from '../schemas';
import type { BookingConfirmedOwnerData } from '../schemas';

export function BookingConfirmedOwner(data: BookingConfirmedOwnerData) {
  const when = formatMeetingTime(data.startUtc, data.endUtc, data.recipientTimeZone, data);
  return (
    <Layout preheader={`${data.inviteeName} booked ${data.eventTitle}: ${when}`}>
      <Heading>New booking</Heading>
      <Paragraph>
        {data.inviteeName} ({data.inviteeEmail}) booked {data.eventTitle}.
      </Paragraph>
      <MeetingCard meeting={data} />
      {data.answers.length === 0 ? null : (
        <Section>
          {data.answers.map((answer) => (
            <Paragraph key={answer.label}>
              <strong>{answer.label}</strong>
              <br />
              {answer.value === '' ? '—' : answer.value}
            </Paragraph>
          ))}
        </Section>
      )}
      <Button href={data.bookingUrl}>View booking</Button>
      <Muted>You get this email because you host this event.</Muted>
    </Layout>
  );
}

BookingConfirmedOwner.PreviewProps = bookingConfirmedOwnerSchema.parse(
  fixtures['booking.confirmed.owner'],
);

export default BookingConfirmedOwner;
