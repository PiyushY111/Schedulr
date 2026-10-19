/** @jsxRuntime automatic */
import { Button, Heading, Layout, Paragraph } from '../components';
import { fixtures } from '../fixtures';
import { formatMeetingTime } from '../format';
import { waitlistExpiredSchema } from '../schemas';
import type { WaitlistExpiredData } from '../schemas';

/** Phase 13 M6: the claim window passed; the time was offered to the next person. */
export function WaitlistExpired(data: WaitlistExpiredData) {
  const when = formatMeetingTime(data.startUtc, data.endUtc, data.recipientTimeZone);
  return (
    <Layout preheader={`The time you were offered for ${data.eventTitle} has gone`}>
      <Heading>The offer has run out</Heading>
      <Paragraph>
        Hi {data.name}, the time we held for you ({when}) was not claimed in 30 minutes, so it went
        to the next person waiting.
      </Paragraph>
      <Button href={data.rebookUrl}>See other times</Button>
    </Layout>
  );
}

WaitlistExpired.PreviewProps = waitlistExpiredSchema.parse(fixtures['waitlist.expired']);

export default WaitlistExpired;
