/** @jsxRuntime automatic */
import { Button, Heading, Layout, MeetingCard, Paragraph } from '../components';
import { fixtures } from '../fixtures';
import { bookingFollowUpSchema } from '../schemas';
import type { BookingFollowUpData } from '../schemas';

/** Phase 10 M3: sent after the meeting (per-event setting), with the feedback link. */
export function BookingFollowUp(data: BookingFollowUpData) {
  return (
    <Layout preheader={`How was ${data.eventTitle}?`} unsubscribeUrl={data.unsubscribeUrl}>
      <Heading>{`How was ${data.eventTitle}?`}</Heading>
      <Paragraph>
        {`Hi ${data.inviteeName}, thanks for meeting with ${data.hostName}.`}
        {data.feedbackUrl === undefined ? '' : ' How did it go? It takes a few seconds.'}
      </Paragraph>
      {data.feedbackUrl === undefined ? null : (
        <Button href={data.feedbackUrl}>Share quick feedback</Button>
      )}
      <MeetingCard meeting={data} showLocation={false} />
      {data.rebookUrl === undefined ? null : (
        <Paragraph>
          Want to meet again? <a href={data.rebookUrl}>Book another time</a>.
        </Paragraph>
      )}
    </Layout>
  );
}

BookingFollowUp.PreviewProps = bookingFollowUpSchema.parse(fixtures['booking.follow-up']);

export default BookingFollowUp;
