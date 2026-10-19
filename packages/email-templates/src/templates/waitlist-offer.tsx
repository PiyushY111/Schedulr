/** @jsxRuntime automatic */
import { Button, Heading, Layout, Muted, Paragraph } from '../components';
import { fixtures } from '../fixtures';
import { formatInstant, formatMeetingTime } from '../format';
import { waitlistOfferSchema } from '../schemas';
import type { WaitlistOfferData } from '../schemas';

/** Phase 13 M6: a time freed up and is held for this person until `expiresAt`. */
export function WaitlistOffer(data: WaitlistOfferData) {
  const when = formatMeetingTime(data.startUtc, data.endUtc, data.recipientTimeZone);
  const until = formatInstant(data.expiresAt, data.recipientTimeZone);
  return (
    <Layout preheader={`A time opened up for ${data.eventTitle}. Claim it by ${until}.`}>
      <Heading>A time opened up</Heading>
      <Paragraph>
        Hi {data.name}, a time for {data.eventTitle} with {data.hostName} is free: {when}.
      </Paragraph>
      <Paragraph>It is held for you until {until}.</Paragraph>
      <Button href={data.claimUrl}>Claim this time</Button>
      <Muted>After that it goes to the next person waiting. This link works once.</Muted>
    </Layout>
  );
}

WaitlistOffer.PreviewProps = waitlistOfferSchema.parse(fixtures['waitlist.offer']);

export default WaitlistOffer;
