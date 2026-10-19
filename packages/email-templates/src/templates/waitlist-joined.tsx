/** @jsxRuntime automatic */
import { Button, Heading, Layout, Muted, Paragraph } from '../components';
import { fixtures } from '../fixtures';
import { waitlistTargetText } from '../format';
import { waitlistJoinedSchema } from '../schemas';
import type { WaitlistJoinedData } from '../schemas';

/** Phase 13 M6: on the waitlist for a full time (or day). */
export function WaitlistJoined(data: WaitlistJoinedData) {
  const when = waitlistTargetText(data.target, data.recipientTimeZone);
  const ahead = data.position - 1;
  return (
    <Layout preheader={`You are on the waitlist for ${data.eventTitle}`}>
      <Heading>You are on the waitlist</Heading>
      <Paragraph>
        Hi {data.name}, you are waiting for {data.eventTitle} with {data.hostName}: {when}.
      </Paragraph>
      <Paragraph>
        {ahead === 0
          ? 'You are first in line.'
          : `${String(ahead)} ${ahead === 1 ? 'person is' : 'people are'} ahead of you.`}{' '}
        If a time frees up, we email you a link to claim it within 30 minutes.
      </Paragraph>
      <Button href={data.leaveUrl}>Leave the waitlist</Button>
      <Muted>This link is yours: it takes you off the waitlist.</Muted>
    </Layout>
  );
}

WaitlistJoined.PreviewProps = waitlistJoinedSchema.parse(fixtures['waitlist.joined']);

export default WaitlistJoined;
